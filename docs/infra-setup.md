# AWS インフラ手順書

`https://yuzumoto.mu-k.net` で静的サイトを配信する AWS 環境を、AWS CLI で構築する手順。

```text
ブラウザ ─ Route53 ─ CloudFront (ACM 証明書) ─ OAC ─ S3 (非公開)
GitHub Actions ─ OIDC ─ IAM ロール ─ S3 へのアップロード / CloudFront のキャッシュ削除
```

> - コマンドの引数は AWS CLI 2.32.4 でオフライン検証済み（`aws s3` と `wait` を除く）。実際の AWS 環境への適用は未検証。
> - このリポジトリは public。コマンドの出力（アカウント ID、ARN など）をコミットや Issue に貼らないこと。

## 0. 準備

必要なもの:

- AWS CLI v2（認証設定済み）、`jq`、`gh`（ログイン済み）
- S3 / ACM / CloudFront / Route53 / IAM を操作できる AWS 権限
- Route53 の `mu-k.net` パブリックホストゾーン（作成済みが前提）

以降のコマンドは、**同じターミナルでリポジトリ直下から**順に実行する。ターミナルを開き直したときは、この節と「[変数の復元](#変数の復元)」を実行する。

```sh
export AWS_PAGER=""
export DOMAIN="yuzumoto.mu-k.net"
export ZONE_NAME="mu-k.net"
export AWS_REGION="ap-northeast-1"
export S3_BUCKET="yuzumoto-mu-k-net"
export PROJECT="yuzumoto-maker"
export GITHUB_REPO="KITA-DS12/yuzumoto-maker"
export DEPLOY_ROLE="yuzumoto-maker-deploy"
export WORK_DIR="$HOME/yuzumoto-infra"
mkdir -p "$WORK_DIR"
```

`WORK_DIR` には設定用の JSON を置く。アカウント ID を含むため、リポジトリの外に作る。

```sh
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ZONE_ID=$(aws route53 list-hosted-zones-by-name --dns-name "$ZONE_NAME" --query "HostedZones[?Name=='${ZONE_NAME}.' && Config.PrivateZone==\`false\`].Id | [0]" --output text)
echo "account=${AWS_ACCOUNT_ID} zone=${ZONE_ID}"
```

**確認**: アカウント ID が想定どおりで、`zone` が `/hostedzone/...` になっている。`None` の場合はホストゾーンがないので、先に進まない。

## 1. S3 バケット

バケット名はドメインと同じにしない。AWS は、静的ウェブサイトホスティング専用の場合を除き、バケット名のピリオドを避けるよう推奨している（[命名規則](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html)）。この構成では CloudFront 経由で配信するため、名前を一致させる必要もない。

```sh
aws s3api create-bucket --bucket "$S3_BUCKET" --region "$AWS_REGION" --create-bucket-configuration "LocationConstraint=${AWS_REGION}"
aws s3api put-public-access-block --bucket "$S3_BUCKET" --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
```

`BucketAlreadyExists` になったら、`S3_BUCKET` を別の名前に変えて再実行する。

**確認**: 4 項目とも `true` になっている。

```sh
aws s3api get-public-access-block --bucket "$S3_BUCKET"
```

**削除**: [8-4](#8-4-s3-バケット)

## 2. ACM 証明書

CloudFront で使う証明書は **us-east-1** で発行する必要がある（[要件](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-requirements.html)）。

```sh
export CERT_ARN=$(aws acm request-certificate --region us-east-1 --domain-name "$DOMAIN" --validation-method DNS --query CertificateArn --output text)
echo "$CERT_ARN"
```

検証用の CNAME を取得する。発行直後は `null` になることがあるので、値が出るまで数秒おいて再実行する。

```sh
aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" --query "Certificate.DomainValidationOptions[0].ResourceRecord" --output json > "$WORK_DIR/cert-record.json"
cat "$WORK_DIR/cert-record.json"
```

CNAME を Route53 に登録し、発行を待つ。

```sh
jq '{Changes: [{Action: "UPSERT", ResourceRecordSet: {Name: .Name, Type: .Type, TTL: 300, ResourceRecords: [{Value: .Value}]}}]}' "$WORK_DIR/cert-record.json" > "$WORK_DIR/cert-dns.json"
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "file://$WORK_DIR/cert-dns.json"
aws acm wait certificate-validated --region us-east-1 --certificate-arn "$CERT_ARN"
```

**確認**: `ISSUED` と表示される。

```sh
aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" --query "Certificate.Status" --output text
```

この CNAME は発行後も消さない。消すと証明書の自動更新が止まる（[DNS 検証](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html)）。

**削除**: [8-3](#8-3-acm-証明書)

## 3. CloudFront ディストリビューション

### 3-1. OAC

S3 を非公開のまま CloudFront からだけ読めるようにする設定（[OAC](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)）。

```sh
export OAC_ID=$(aws cloudfront create-origin-access-control --origin-access-control-config "Name=${PROJECT},SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" --query "OriginAccessControl.Id" --output text)
echo "$OAC_ID"
```

### 3-2. ディストリビューション

```sh
cat > "$WORK_DIR/distribution.json" <<EOF
{
  "CallerReference": "${PROJECT}-$(date +%s)",
  "Comment": "${PROJECT}",
  "Enabled": true,
  "IsIPV6Enabled": true,
  "HttpVersion": "http2and3",
  "DefaultRootObject": "index.html",
  "Aliases": { "Quantity": 1, "Items": ["${DOMAIN}"] },
  "Origins": {
    "Quantity": 1,
    "Items": [
      {
        "Id": "s3",
        "DomainName": "${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com",
        "OriginAccessControlId": "${OAC_ID}",
        "S3OriginConfig": { "OriginAccessIdentity": "" }
      }
    ]
  },
  "DefaultCacheBehavior": {
    "TargetOriginId": "s3",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": {
      "Quantity": 2,
      "Items": ["GET", "HEAD"],
      "CachedMethods": { "Quantity": 2, "Items": ["GET", "HEAD"] }
    },
    "Compress": true,
    "CachePolicyId": "658327ea-f89d-4fab-a63d-7e88639e58f6"
  },
  "CustomErrorResponses": {
    "Quantity": 2,
    "Items": [
      { "ErrorCode": 403, "ResponsePagePath": "/404.html", "ResponseCode": "404", "ErrorCachingMinTTL": 10 },
      { "ErrorCode": 404, "ResponsePagePath": "/404.html", "ResponseCode": "404", "ErrorCachingMinTTL": 10 }
    ]
  },
  "ViewerCertificate": {
    "ACMCertificateArn": "${CERT_ARN}",
    "SSLSupportMethod": "sni-only",
    "MinimumProtocolVersion": "TLSv1.2_2021"
  }
}
EOF
export DISTRIBUTION_ID=$(aws cloudfront create-distribution --distribution-config "file://$WORK_DIR/distribution.json" --query "Distribution.Id" --output text)
echo "$DISTRIBUTION_ID"
```

設定の理由:

- **`CachePolicyId`**: AWS 管理の [CachingOptimized](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html)。既定で 24 時間キャッシュするため、デプロイ時にキャッシュ削除が要る。
- **403 も 404 ページに割り当てる**: `s3:ListBucket` を許可しない場合、S3 は存在しないファイルに 403 を返す（[GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)）。全ページを事前生成しているため、SPA 用に `/index.html` を返す設定にはしない。
- **`/404.html` は未実装**: 別 Issue で追加する。

### 3-3. バケットポリシー

このディストリビューションだけに読み取りを許可する。

```sh
cat > "$WORK_DIR/bucket-policy.json" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCloudFrontServicePrincipalReadOnly",
      "Effect": "Allow",
      "Principal": { "Service": "cloudfront.amazonaws.com" },
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::${S3_BUCKET}/*",
      "Condition": {
        "StringEquals": {
          "AWS:SourceArn": "arn:aws:cloudfront::${AWS_ACCOUNT_ID}:distribution/${DISTRIBUTION_ID}"
        }
      }
    }
  ]
}
EOF
aws s3api put-bucket-policy --bucket "$S3_BUCKET" --policy "file://$WORK_DIR/bucket-policy.json"
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION_ID"
```

**確認**: `Deployed` と表示される。

```sh
aws cloudfront get-distribution --id "$DISTRIBUTION_ID" --query "Distribution.Status" --output text
```

**削除**: [8-2](#8-2-cloudfront)

## 4. Route53 レコード

IPv6 を有効にしているため、A と AAAA の 2 つを作る（[CloudFront へのルーティング](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-to-cloudfront-distribution.html)）。`Z2FDTNDATAQYW2` は CloudFront 共通の固定値で、`EvaluateTargetHealth` は `false` しか指定できない（[AliasTarget](https://docs.aws.amazon.com/Route53/latest/APIReference/API_AliasTarget.html)）。

まず、同じ名前のレコードがないことを確認する。`UPSERT` は既存のレコードを上書きするため、`[]` 以外が出たら先に進まない。

```sh
aws route53 list-resource-record-sets --hosted-zone-id "$ZONE_ID" --query "ResourceRecordSets[?Name=='${DOMAIN}.']" --output json
```

```sh
export CF_DOMAIN=$(aws cloudfront get-distribution --id "$DISTRIBUTION_ID" --query "Distribution.DomainName" --output text)
cat > "$WORK_DIR/site-dns.json" <<EOF
{
  "Changes": [
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "${DOMAIN}",
        "Type": "A",
        "AliasTarget": { "HostedZoneId": "Z2FDTNDATAQYW2", "DNSName": "${CF_DOMAIN}", "EvaluateTargetHealth": false }
      }
    },
    {
      "Action": "UPSERT",
      "ResourceRecordSet": {
        "Name": "${DOMAIN}",
        "Type": "AAAA",
        "AliasTarget": { "HostedZoneId": "Z2FDTNDATAQYW2", "DNSName": "${CF_DOMAIN}", "EvaluateTargetHealth": false }
      }
    }
  ]
}
EOF
export CHANGE_ID=$(aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "file://$WORK_DIR/site-dns.json" --query "ChangeInfo.Id" --output text)
aws route53 wait resource-record-sets-changed --id "$CHANGE_ID"
```

**確認**: どちらも IP アドレスが表示される。

```sh
dig +short "$DOMAIN" A
dig +short "$DOMAIN" AAAA
```

**削除**: [8-1](#8-1-route53-レコード)

## 5. 手動デプロイで動作確認

```sh
pnpm install
pnpm build
aws s3 sync build/ "s3://${S3_BUCKET}/" --delete --region "$AWS_REGION"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*"
```

**確認**: 順に `200`、`301`、`403` が表示される。

```sh
curl -s -o /dev/null -w '%{http_code}\n' "https://${DOMAIN}/"
curl -s -o /dev/null -w '%{http_code}\n' "http://${DOMAIN}/"
curl -s -o /dev/null -w '%{http_code}\n' "https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/index.html"
```

3 つ目は、S3 を直接開けないことの確認。存在しない URL の表示は、`/404.html` を追加してから確認する。

## 6. GitHub Actions 用の IAM ロール

長期アクセスキーを作らず、OIDC で実行のたびに一時的な認証情報を受け取る（[GitHub の手順](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)）。

### 6-1. OIDC プロバイダ

同じ URL のプロバイダは AWS アカウントで共有する。先に有無を確認する。

```sh
aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[?contains(Arn, 'token.actions.githubusercontent.com')].Arn" --output text
```

何も表示されなかった場合だけ作成する。`--thumbprint-list` は省略できる（[リファレンス](https://docs.aws.amazon.com/cli/latest/reference/iam/create-open-id-connect-provider.html)）。

```sh
aws iam create-open-id-connect-provider --url "https://token.actions.githubusercontent.com" --client-id-list "sts.amazonaws.com"
```

### 6-2. ロール

`main` ブランチで動くジョブだけがロールを使えるようにする。

このリポジトリの `sub` は、所有者とリポジトリの ID を含む形式（`repo:OWNER@ID/REPO@ID:...`）になる（[OIDC リファレンス](https://docs.github.com/en/actions/reference/security/oidc)）。ID なしの従来形式で書くと認証に失敗するため、実際の値を GitHub から取得する。

```sh
export SUB_PREFIX=$(gh api "repos/${GITHUB_REPO}/actions/oidc/customization/sub" --jq .sub_claim_prefix)
echo "$SUB_PREFIX"
```

```sh
cat > "$WORK_DIR/trust-policy.json" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::${AWS_ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "${SUB_PREFIX}:ref:refs/heads/main"
        }
      }
    }
  ]
}
EOF
aws iam create-role --role-name "$DEPLOY_ROLE" --assume-role-policy-document "file://$WORK_DIR/trust-policy.json"
```

workflow のジョブに `environment:` を指定すると `sub` の形式が変わり、この条件に一致しなくなる。

### 6-3. 権限

`s3 sync --delete` とキャッシュ削除に必要な操作だけを許可する（[S3 のアクション](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html)、[CloudFront のアクション](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazoncloudfront.html)）。

```sh
cat > "$WORK_DIR/deploy-policy.json" <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::${S3_BUCKET}"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::${S3_BUCKET}/*"
    },
    {
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::${AWS_ACCOUNT_ID}:distribution/${DISTRIBUTION_ID}"
    }
  ]
}
EOF
aws iam put-role-policy --role-name "$DEPLOY_ROLE" --policy-name deploy --policy-document "file://$WORK_DIR/deploy-policy.json"
```

**確認**: `sub` が `${SUB_PREFIX}:ref:refs/heads/main` と一致し、権限が上の 3 つだけになっている。

```sh
aws iam get-role --role-name "$DEPLOY_ROLE" --query "Role.AssumeRolePolicyDocument.Statement[0].Condition"
aws iam get-role-policy --role-name "$DEPLOY_ROLE" --policy-name deploy --query "PolicyDocument.Statement"
```

**削除**: [8-5](#8-5-iam)

## 7. GitHub への登録

デプロイ workflow で使う値を登録する。ロール ARN はアカウント ID を含むため、ログで伏せられる Secrets に入れる。

```sh
gh secret set AWS_ROLE_ARN --repo "$GITHUB_REPO" --body "arn:aws:iam::${AWS_ACCOUNT_ID}:role/${DEPLOY_ROLE}"
gh variable set AWS_REGION --repo "$GITHUB_REPO" --body "$AWS_REGION"
gh variable set S3_BUCKET --repo "$GITHUB_REPO" --body "$S3_BUCKET"
gh variable set CLOUDFRONT_DISTRIBUTION_ID --repo "$GITHUB_REPO" --body "$DISTRIBUTION_ID"
```

**確認**:

```sh
gh secret list --repo "$GITHUB_REPO"
gh variable list --repo "$GITHUB_REPO"
```

**削除**: `gh secret delete <名前>` / `gh variable delete <名前>`

## 8. 削除

環境を撤去するときの手順。**サイトは閲覧できなくなり、元に戻せない。** 依存関係があるため上から順に実行する。

### 変数の復元

「[0. 準備](#0-準備)」を実行してから、作成済みのリソースの ID を取得する。

```sh
export DISTRIBUTION_ID=$(aws cloudfront list-distributions --query "DistributionList.Items[?Comment=='${PROJECT}'].Id | [0]" --output text)
export OAC_ID=$(aws cloudfront list-origin-access-controls --query "OriginAccessControlList.Items[?Name=='${PROJECT}'].Id | [0]" --output text)
export CERT_ARN=$(aws acm list-certificates --region us-east-1 --query "CertificateSummaryList[?DomainName=='${DOMAIN}'].CertificateArn | [0]" --output text)
echo "distribution=${DISTRIBUTION_ID} oac=${OAC_ID} cert=${CERT_ARN}"
```

### 8-1. Route53 レコード

手順 4 で作った JSON を使う。

```sh
jq '.Changes[].Action = "DELETE"' "$WORK_DIR/site-dns.json" > "$WORK_DIR/site-dns-delete.json"
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "file://$WORK_DIR/site-dns-delete.json"
```

### 8-2. CloudFront

無効化して反映を待ってから削除する（[削除手順](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowToDeleteDistribution.html)）。

```sh
export ETAG=$(aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --query ETag --output text)
aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --query DistributionConfig --output json | jq '.Enabled = false' > "$WORK_DIR/distribution-disabled.json"
aws cloudfront update-distribution --id "$DISTRIBUTION_ID" --if-match "$ETAG" --distribution-config "file://$WORK_DIR/distribution-disabled.json" --query "Distribution.Status" --output text
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION_ID"
```

```sh
export ETAG=$(aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --query ETag --output text)
aws cloudfront delete-distribution --id "$DISTRIBUTION_ID" --if-match "$ETAG"
export OAC_ETAG=$(aws cloudfront get-origin-access-control --id "$OAC_ID" --query ETag --output text)
aws cloudfront delete-origin-access-control --id "$OAC_ID" --if-match "$OAC_ETAG"
```

### 8-3. ACM 証明書

```sh
aws acm delete-certificate --region us-east-1 --certificate-arn "$CERT_ARN"
jq '.Changes[].Action = "DELETE"' "$WORK_DIR/cert-dns.json" > "$WORK_DIR/cert-dns-delete.json"
aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch "file://$WORK_DIR/cert-dns-delete.json"
```

### 8-4. S3 バケット

中身ごと削除する。先に一覧で中身を確認する。

```sh
aws s3 ls "s3://${S3_BUCKET}/" --recursive --region "$AWS_REGION"
```

```sh
aws s3 rb "s3://${S3_BUCKET}" --force --region "$AWS_REGION"
```

### 8-5. IAM

```sh
aws iam delete-role-policy --role-name "$DEPLOY_ROLE" --policy-name deploy
aws iam delete-role --role-name "$DEPLOY_ROLE"
```

OIDC プロバイダは、ほかのリポジトリが使っている可能性があるため残す。

# Publicação no Google Cloud (Cloud Run)

O portal roda no Cloud Run (projeto `stg-jsl-reverso`, região `southamerica-east1`), na URL padrão `https://portal-briefings-435721483210.southamerica-east1.run.app`. Uma instância só (`--max-instances=1`), porque os dados ficam em arquivos. A pasta de dados é um bucket do Cloud Storage montado em `/data` (`DATA_DIR=/data`): dados e anexos sobrevivem a reinícios e a novos deploys.

Segredos no Secret Manager (nunca no código): `portal-gemini-api-key`, `portal-google-sa-json`, `portal-access-code`, `portal-paperclip-api-key`. Para SMTP, crie `portal-smtp-pass` e acrescente `SMTP_PASS=portal-smtp-pass:latest` em `--set-secrets`, mais `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` e `MAIL_FROM` em `--set-env-vars`. Sem SMTP o e-mail fica simulado: o link de login cai em `outbox.jsonl` no bucket.

## Publicar ou atualizar

Na raiz do repositório, com `gcloud` autenticado e projeto `stg-jsl-reverso`:

```
gcloud run deploy portal-briefings --source . --region=southamerica-east1 \
 --service-account=portal-briefings@stg-jsl-reverso.iam.gserviceaccount.com \
 --execution-environment=gen2 --min-instances=0 --max-instances=1 --memory=512Mi --allow-unauthenticated \
 --add-volume=name=data,type=cloud-storage,bucket=portal-briefings-data-stg-jsl-reverso \
 --add-volume-mount=volume=data,mount-path=/data \
 --set-env-vars="^@^DATA_DIR=/data@GOOGLE_DRIVE_FOLDER_ID=18Xs5KleVz6LBfT1xq7CKIRjNu1Z5K2Q2@IA_MODEL=gemini-3.8-flash@TRUST_PROXY=true@PORTAL_PUBLIC_URL=<URL do serviço>@PAPERCLIP_URL=<URL do Paperclip>@PAPERCLIP_COMPANY_ID=<id da empresa>@YODA_AGENT_ID=0a11b5c5-bfe7-4ea7-9328-c765033a2bd2" \
 --set-secrets="GEMINI_API_KEY=portal-gemini-api-key:latest,GOOGLE_SERVICE_ACCOUNT_JSON=portal-google-sa-json:latest,PORTAL_ACCESS_CODE=portal-access-code:latest,PAPERCLIP_PORTAL_API_KEY=portal-paperclip-api-key:latest"
```

`TRUST_PROXY=true` porque o Cloud Run é um proxy reverso. Para trocar um segredo: `gcloud secrets versions add <nome> --data-file=-` e publique de novo.

O build usa o `Dockerfile` da raiz. A conta que faz o build (`435721483210-compute@developer.gserviceaccount.com`) precisa de leitura nos buckets `run-sources-stg-jsl-reverso-southamerica-east1` e `stg-jsl-reverso_cloudbuild` e de escrita no repositório `cloud-run-source-deploy` do Artifact Registry.

## Voltar atrás

```
gcloud run revisions list --service=portal-briefings --region=southamerica-east1
gcloud run services update-traffic portal-briefings --region=southamerica-east1 --to-revisions=<revisão boa>=100
```

Os dados no bucket não são afetados. Para tirar o portal do ar: `gcloud run services delete portal-briefings --region=southamerica-east1` (o bucket permanece).

---
"@pakshi/cli": patch
---

Pakshi Cloud now confirms the source commit and its `pakshi.json` before launching a deployment, publishing a preview or restoring a backup. If the source is missing or doesn't match, the current release stays live. Rebuild with Git and retry. A preview with a source warning remains available for review. If the source service stops responding during a deployment, Pakshi Cloud retries automatically.

A transfer offer identifies the live release and its saved commit, or warns when the original files are missing.

A decision to discard a waiting deployment applies only to the source revision the reviewer saw.

APUYA DSS — INTEGRATED WEBSITE + iMOBILE APUYA TEMPORARY WEB IMS
==================================================================

This package includes the APUYA DSS website and its IMS Integration &
Validation page. iMobileApuya IMS and DSS use separate Supabase projects.

For the implemented live bridge, deployment order, role scoping, API contract,
and limitations, read:

  docs/IMS-DSS-LIVE-INTEGRATION.md
  docs/IMS-API-CONTRACT.md

The bridge sends branch inventory entries, aggregate tank movements, and daily
reports from IMS into a read-only DSS mirror and updates that view through
Realtime. CSV transaction validation remains available for sale-level records;
the current IMS schema does not contain an individual sales ledger. No province
field or selector is added. User accounts remain separate between the projects.

IMPORTANT SECURITY NOTE
-----------------------
The uploaded source archive included a private .env file with a Supabase
service-role key and email credentials. The output ZIP excludes .env. Rotate
those credentials before using the project, then keep the replacement values in
a local .env file only. Never put the service-role key in frontend JavaScript or
a shared archive.

The output ZIP intentionally excludes .env and node_modules.

APUYA DSS — INTEGRATED WEBSITE + iMOBILE APUYA TEMPORARY WEB IMS
==================================================================

This package includes the existing APUYA DSS website, the IMS Integration &
Validation page, and a temporary Supabase-backed iMOBILE APUYA web IMS.

For the new IMS setup, SQL migration order, roles, demo workflow, API contract,
security notes, and limitations, read:

  README-IMS-SETUP.md
  docs/IMS-API-CONTRACT.md

The temporary IMS is integrated into the existing DSS navigation and uses the
same Supabase project. It mirrors LPG size totals into the existing DSS inventory
monitor and sends sales to the existing IMS Integration & Validation monitor.

IMPORTANT SECURITY NOTE
-----------------------
The uploaded source archive included a private .env file with a Supabase
service-role key and email credentials. The output ZIP excludes .env. Rotate
those credentials before using the project, then keep the replacement values in
a local .env file only. Never put the service-role key in frontend JavaScript or
a shared archive.

The output ZIP intentionally excludes .env and node_modules.

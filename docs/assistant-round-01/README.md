# Petite Assistant · PD-NEW-QA-ROUND-01-2026-12-30

Development only. All nine baseline answers matched the supplied patch before replacement. Preserved 154 business and 59 technical identifiers. No content approval, live data mutation or release is represented here.

The 51 new cases and 249 regression cases from section 01 are tracked by original ID in qa-status.csv. BLOCKED means staging evidence is missing. Local fixtures in test/help.test.js use a synthetic public price and a stubbed reviewer. They do not establish model quality, live pricing, feature availability, legal approval or browser navigation.

Local examples from the deterministic checks

- ״כמה עוחלה?״ uses the current verified public price. ״כמה זה עולה לי?״ carries no amount.
- ״הקישור לשטיח שבור ומה יתאים במקום?״ starts with technical assistance and offers one mail action. Styling depends on entitlement.
- ״אני רוצה לבטל עכשיו״ gives the studio mail action immediately.

Before release, verify the proposed copy and enabled sources with their owners. Run acceptance on isolated synthetic accounts and test data with authorized model access. Check both device sizes, an existing questionnaire, private room selection and all other destinations. Record sanitized evidence for each ID and keep critical failures blocked. No automated publishing. To roll back, revert this pair of commits in development and validate the previous versions before deployment.

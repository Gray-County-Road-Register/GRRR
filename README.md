# Gray County Road Registry (GRRR)

Independent, free, publicly accessible, geographically referenced history of rural road conditions, maintenance, improvements and public information in Gray County, Kansas. Affiliated with Gray County Watch; registry evidence remains independent of editorial content.

## Charter
- Document, not dictate. County participation is voluntary; no reporting obligations are imposed.
- Viewing requires no account. Positive and negative observations are equally welcome. No employee ratings or personal accusations.
- Distinguish resident reports, corroborated observations and official documents. Absence of observations is not proof of absent maintenance.
- Preserve corrections and source references. Remove sensitive personal details and abusive content.
- Observe safely from public roads; never use a phone while driving or enter private property. This is not an emergency or county service.

## Prototype
The map queries the [Kansas NG911 road centerline service](https://services.kansasgis.org/arcgis4/rest/services/NG911/NG911/MapServer/1), credited to Kansas PSAPs, NG911 Coordinating Council and DASC. [Public distribution catalog](https://www.arcgis.com/home/item.html?id=a922f0fa907845a19c4e664055347c61). County coverage, data terms, browser compatibility and maintenance jurisdiction remain unverified. Live preview only; no geometry is permanently republished. Source segment IDs are provisional, not permanent registry IDs. No official maintenance history has been imported.

## Contributions
Anonymous intake is required: no contributor account, name, email, phone, or private travel history. Public records contain only road position, observation date, reviewed content and evidence classification. Intake is disabled until a secure backend and private moderator queue exist. The application must not intentionally retain IP addresses or publish connection metadata; infrastructure providers may retain operational logs. Use bounded, privacy-preserving abuse controls, server-side validation, and no direct anonymous writes to public records. Photos require metadata removal, re-encoding and review for identifying details. Corrections reference the original record. No public GitHub issue intake.

## Terrain and sight distance

Open [Road Safety with terrain filters](https://gray-county-road-register.github.io/GRRR/safety/#terrain) or [the registry map](https://gray-county-road-register.github.io/GRRR/#terrain). The two maps share the same screening snapshot and independent grade, sight line and field verification controls. See [methods and limitations](docs/terrain-sight.md) before interpreting a location.

## Data
observations.json is the initially empty public dataset. Future records require id, segment_id (source identifier for prototype), observed_on (ISO date), published_on, category, description, evidence_status (reported/corroborated/official), source, and optional condition (good/fair/poor/unknown). Corrections include supersedes. Do not infer current condition from old records.

## Deployment
Settings > Pages > Deploy from a branch > main > / (root). Expected URL: https://gray-county-road-register.github.io/GRRR/. No paid backend needed for this prototype. Verify map loading, source counts, mobile/keyboard access and contribution workflow before announcement.

## Next gates
1. Validate source terms, road coverage and jurisdiction; establish permanent segment IDs and source crosswalk.
2. Verify map endpoint, failure handling and accessibility; review map tile and dependency policies.
3. Establish moderator roles, retention/correction policy and safe photo intake.
4. Deploy and independently test before public launch.

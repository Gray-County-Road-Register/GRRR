# Updating a GRRR observation

## Residents

Open a public observation from the map, the observation list, or a road's history. Select **Update or add photo**. Check the linked record and the location, describe what changed or attach a photo, then submit it for review. If reporting a duplicate, identify the other report in the note. On Android, **Choose photo** asks for the system file chooser. If the phone asks which app to use, select **Files**. The receipt shows the filename once GRRR confirms the upload. The name stays on your device. If the upload is unconfirmed, check the report before trying again. A same-road suggestion is optional. Different events can happen on the same road.

## Moderators

Open the [moderator console](https://gray-county-road-register.github.io/GRRR/moderator.html). Only enabled GRRR moderators can review or save changes.

**Remember me on this device** is optional. On a trusted device, it keeps a rotating sign-in token in that browser for up to 30 days. GRRR checks moderator access again before showing the queue. Sign out to forget the session. The console saves no password, report text or photos for this feature.

For a new report with a photo, check the details and photo preview in **Pending** or **Photos**. Look for faces, plates, addresses and other identifying details. Tap **Approve observation & photo** once to publish both. You can also edit the details in **Review report** and use the same button. If either part fails, neither becomes public. To keep the image private while publishing the report, use **Publish text only** in the editor.

If automatic review already published the report, check the preview in **Photos** and tap **Approve photo**. The text stays published. Private originals never become public.

**Approve update** is available directly in Pending and Photos for linked requests. Check the displayed result and any photo for identifying details. One tap applies the update and publishes the previewed photo together. It records your decision in the private history. There is no second prompt. Photo-only and duplicate requests keep the existing public details. Other updates use the displayed proposal. A saved moderator draft takes precedence. To change the result, open **Review report** and edit it manually.

If the photo cannot be shown, refresh the queue. If another photo is waiting on the published report, review that image first. A changed report or photo requires a fresh review.

Routine new observations can appear as **Auto-reviewed · reported** with an approximate map pin. The label describes checks on wording and location. The road condition still comes from a community report. Open **Published** to check the first and sixth automatic posts each UTC day. Look for **Selected for a spot check**. Check **Photos** even when **Pending** is empty.

See [Automatic review](automatic-review.md) for the rules and the procedure to pause it.

- **Pending** lets you edit the road, location, observation date, category, condition, activity, severity and description. Save a private draft or review the text for publication. A rejection requires an internal reason.
- **Published** lets you correct an existing report. Check the public fields and enter the correction reason. The record keeps its public ID and publication date. A private history records changes. If another moderator saved a newer version, refresh and compare before trying again.
- **Merge** lets you compare a suggestion to the original. Check the final fields, which will replace the original display fields. Keep the existing location and description for a photo-only change. For an independently submitted duplicate, choose the matching published report. A linked request can only be merged into its original or rejected. The merged submission stays in the private history, with one public record and one map location.
- For a photo on an existing public report, open **Published → Edit report → Add photo** or **Replace photo**. Choose an image and check the preview for faces, plates, addresses and other identifying details. **Approve & publish photo** immediately publishes your selected image and records your decision. Any previous approved image stays in private history. A separate waiting photo still needs review. Save text changes separately.
- **Upload for photo review** keeps the photo private. Replacing a waiting image this way requires confirmation. For a pending observation, check the new preview and use **Approve observation & photo**. Resident photos require moderator approval. If another moderator changes an image while you are editing, refresh before trying again.

## Posting an observation on Gray County Watch

1. In **Published**, choose **Facebook post** on the observation. GRRR opens a fresh copy of its public details with a link to the observation on the map. A missing or withdrawn report cannot generate a new draft.
2. Review the text for accuracy and identifying information. Edits here affect only the draft. If an approved photo is available, use **Download photo** to save it for attachment. Check that it is appropriate for Facebook.
3. Select **Copy post**. If the browser blocks copying, the text is selected for you to copy manually.
4. Select **Open GCW**, switch to **Gray County Watch** in Facebook, and create a post. Paste the text, attach the downloaded image if desired, and check the posting identity and preview before publishing.

Facebook controls Page access. GRRR never posts automatically and has no Facebook publishing credentials. Closing the preview or leaving the list discards the working draft. Corrections made later in GRRR appear at the linked observation. Update any copied text or photos on Facebook separately.

## Before a commission meeting

1. Open **County report** and confirm the meeting on the [county calendar](https://www.grayco.org/meetings). Change the suggested date for rescheduled meetings. The list of meetings is a snapshot. Dates outside the list are estimates.
2. Check the Central time window. **Prepare report** counts each published record once if it was published or last corrected in the selected period. It uses the current public version. It does not recreate a historical snapshot. Pending records, private reasons, raw submissions and precise coordinates are excluded.
3. Review the draft addressed to Public Works and the County Clerk. If the email app limits message length, use the copy or download control to include the full list. Press Send in the email app.
4. After sending, save the cutoff on this device so the next period includes changes received before the meeting. Coordinate with other moderators before sending, since this timestamp is local to the browser. Nothing is sent on a schedule.

## Deployment and checks

Test the migration on disposable PostgreSQL with the synthetic regression suite in the source-check workflow. Apply the moderator edit migration only to Gray County Watch. Keep existing authentication and validation settings. Deploy the moderator function with its validation module and the intake function with its validation and gateway protocol modules before publishing the client. The photo delivery endpoint continues to resolve one current approved image through the database.

For recovery, roll the browser back first. Preserve the database history and private evidence. The old moderator console must not overwrite a new draft or publish a linked suggestion directly.

# GRRR moderator phone alerts

Use the [moderator console](https://gray-county-road-register.github.io/GRRR/moderator.html) as your dashboard. Add it to your phone's home screen for quick access.

## Open an observation from your phone

Tap **Review observation** in a new GRRR alert. If Android opens Pushover first, expand the message and tap that link. Pushover controls how [supplementary links](https://pushover.net/api#urls) appear on the device. Older alerts and test messages open the general queue.

Sign in if prompted. The console opens the exact submission, even if newer reports have arrived. On your own device, select **Remember me on this device** to keep your sign-in in the same browser. Opening an alert never approves anything.

- For a pending report with a photo, check the details and the preview, then tap **Approve observation & photo**.
- For a suggested change, check the original and the proposed change before tapping **Approve update**.
- For a pending text-only report, review the fields in the editor, check the review box and tap **Publish reviewed record**.
- If the text is public already, the link shows the photo awaiting review or confirms that no approval is needed. A closed or missing report shows an explanation.

**Refresh** rechecks the same submission. Choose **Pending**, **Published** or **Photos** to leave the alert and see the full queue.

## Enable push notifications

1. Install [Pushover](https://pushover.net/) on your phone, sign in, and register an application called **GRRR moderation** in your Pushover account.
2. In [GRRR GitHub Actions secrets](https://github.com/Gray-County-Road-Register/GRRR/settings/secrets/actions), add `GRRR_PUSHOVER_APP_TOKEN` from the registered application and `GRRR_PUSHOVER_USER_KEY` from your Pushover account. Keep both values private.
3. Run **Deploy protected GRRR intake gateway** on `main` from [GitHub Actions](https://github.com/Gray-County-Road-Register/GRRR/actions). The deployment checks both keys and the registered destination with Pushover before updating the Worker. Look for “Pushover validated an active destination” and a successful deployment. Missing or invalid keys stop deployment and preserve the current gateway. The final check validates the active destination through the deployed Worker itself. Workers using the December 5, 2026 compatibility date require manual redirect handling. Both requests reject redirects and never forward the keys to a new destination.
4. To check delivery, run that workflow on main and select **Send one clearly labeled test notification**. The signed request sends a single **GRRR alert test** through the live Worker. It creates no observation. Rerunning the same job will not send again. A Pushover acceptance confirms queueing. Check the Pushover inbox on the expected phone to confirm receipt.
5. For real reports, look for `grrr_push` events in the private Cloudflare Worker logs. The sender records a result and attempt count without including report details, credentials or device names. A temporary failure or an unconfirmed response gets one retry after five seconds. In rare cases a lost acknowledgment could produce two alerts. A quota error or rejection needs attention and does not trigger a retry. Delivery never changes submission status.

## How links work

The signed intake response gives the Worker the new submission ID in a private header. Public receipts contain only the status. The Worker sends a generic message and a console URL ending in `#review=<submission UUID>`. Pushover receives this reference without any report text, location, image or sign-in credentials. The browser sends the reference to the moderator endpoint after sign-in. The database checks the moderator's access before returning a report. A missing or malformed intake reference falls back to the queue link.

Apply the review link migration before switching the intake and moderator functions to their new database calls. Keep JWT verification enabled. The existing Worker can ignore the new header until the console is ready.

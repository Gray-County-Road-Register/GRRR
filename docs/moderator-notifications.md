# GRRR moderator phone alerts

Use the [moderator console](https://gray-county-road-register.github.io/GRRR/moderator.html) as your dashboard. Add it to your phone's home screen for quick access.

## Enable push notifications

1. Install [Pushover](https://pushover.net/) on your phone, sign in, and register an application called **GRRR moderation** in your Pushover account.
2. In [GRRR GitHub Actions secrets](https://github.com/Gray-County-Road-Register/GRRR/settings/secrets/actions), add `GRRR_PUSHOVER_APP_TOKEN` from the registered application and `GRRR_PUSHOVER_USER_KEY` from your Pushover account. Keep both values private.
3. Run **Deploy protected GRRR intake gateway** on `main` from [GitHub Actions](https://github.com/Gray-County-Road-Register/GRRR/actions). The deployment checks both keys and the registered destination with Pushover before updating the Worker. Look for “Pushover validated an active destination” and a successful deployment. Missing or invalid keys stop deployment and preserve the current gateway. The final check validates the active destination through the deployed Worker itself. Workers using the December 5, 2026 compatibility date require manual redirect handling. Both requests reject redirects and never forward the keys to a new destination.
4. To check delivery, run that workflow on main and select **Send one clearly labeled test notification**. The signed request sends a single **GRRR alert test** through the live Worker. It creates no observation. Rerunning the same job will not send again. A Pushover acceptance confirms queueing. Check the Pushover inbox on the expected phone to confirm receipt.
5. For real reports, look for `grrr_push` events in the private Cloudflare Worker logs. The sender records a result and attempt count without including report details, credentials or device names. A temporary failure or an unconfirmed response gets one retry after five seconds. In rare cases a lost acknowledgment could produce two alerts. A quota error or rejection needs attention and does not trigger a retry. Delivery never changes submission status.

To publish a report, sign in with your existing moderator account, review or edit the position and description, check the review box, and tap **Publish reviewed record**. You can add an internal note. Rejections still require a reason, and photos still require their own review.

The alert carries only a generic message and a link to the console. Opening the notification does not publish anything.

# GRRR moderator phone alerts

Use the [moderator console](https://gray-county-road-register.github.io/GRRR/moderator.html) as your dashboard. Add it to your phone's home screen for quick access.

## Enable push notifications

1. Install [Pushover](https://pushover.net/) on your phone, sign in, and register an application called **GRRR moderation** in your Pushover account.
2. In [GRRR GitHub Actions secrets](https://github.com/Gray-County-Road-Register/GRRR/settings/secrets/actions), add `GRRR_PUSHOVER_APP_TOKEN` from the registered application and `GRRR_PUSHOVER_USER_KEY` from your Pushover account. Keep both values private.
3. Run **Deploy protected GRRR intake gateway** on `main` from [GitHub Actions](https://github.com/Gray-County-Road-Register/GRRR/actions). The deployment checks both keys and the registered destination with Pushover before updating the Worker. Look for “Pushover validated an active destination” and a successful deployment. Missing both keys leaves intake available with a warning. An incomplete pair or a failed validation stops that deployment and leaves the existing Worker in place.
4. Validation does not send a test notification. After the next legitimate report is accepted, confirm your phone receives **GRRR moderation** and that its link opens the private console. If no alert arrives, check the gateway logs for moderator push configuration or delivery errors. The report remains in the queue even when push delivery fails.

To publish a report, sign in with your existing moderator account, review or edit the position and description, check the review box, and tap **Publish reviewed record**. You can add an internal note. Rejections still require a reason, and photos still require their own review.

The alert carries only a generic message and a link to the console. Opening the notification does not publish anything.

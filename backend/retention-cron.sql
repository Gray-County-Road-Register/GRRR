-- Retention runs every 15 minutes, bounded to 5 expired objects per invocation.
-- Never log or persist a reusable authorization token in cron commands.
update public.grrr_maintenance_control set enabled=true where singleton;
select cron.schedule('grrr-photo-retention','*/15 * * * *','select grrr_private.queue_retention()');

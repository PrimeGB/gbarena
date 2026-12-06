-- Email Webhook Configuration
-- Configure email webhook for Founder notifications

-- Insert email webhook URL
insert into public.app_settings (key, value)
values ('email_webhook_url', 'https://gamebattles.app/api/email/notify')
on conflict (key) do update set value = excluded.value;

-- Insert email webhook secret (generated secure random value)
insert into public.app_settings (key, value)
values ('email_webhook_secret', '279W1HloGyXIh5MjgfbR0nKNtep4SPLU')
on conflict (key) do update set value = excluded.value;

-- Insert email from address
insert into public.app_settings (key, value)
values ('email_from', 'GameBattles <onboarding@resend.dev>')
on conflict (key) do update set value = excluded.value;

notify pgrst, 'reload schema';
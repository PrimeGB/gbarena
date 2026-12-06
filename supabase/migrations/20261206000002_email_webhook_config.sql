-- Configure the email webhook URL, shared secret, and sender outside migrations.
-- Never store a webhook secret in version-controlled SQL.
notify pgrst, 'reload schema';

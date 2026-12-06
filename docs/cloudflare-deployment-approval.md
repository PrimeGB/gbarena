# Cloudflare production deployment approval

The existing Workers Builds integration builds `main` and currently deploys
automatically. GitHub environment rules do not gate that Cloudflare deployment.
The `production` environment has no required reviewers, and `main` currently has
no required pull-request approvals. Do not treat either as an approval gate.

## Proposed enforcement

After explicit production-change approval:

1. Keep Workers Builds connected to this repository. Require protected `main`
   pull requests, approving reviews, the existing required checks, and no
   unreviewed direct pushes or administrator bypass. Keep preview builds
   separate from the production branch.
2. Change the production Workers Builds deploy command to
   `npx wrangler versions upload`, so a successful build publishes a version
   without promoting it. Verify the generated version works with this Worker's
   assets and bindings before relying on the change.
3. Record the build's commit SHA and version ID. Promote only that verified
   version using a separate GitHub Actions job protected by required reviewers
   on the `production` environment. Give that job a scoped deployment token;
   do not put it in preview jobs. A merge approval is not a substitute for this
   deployment approval.
4. Restrict other Cloudflare users, tokens, and automation from promoting
   versions or changing Builds settings. Review and audit any necessary
   break-glass access. Otherwise a direct Cloudflare deployment can bypass
   GitHub approval.
5. After approval, verify the active Worker version, its source commit, and
   live routes. Retain the previous version for rollback. Vercel has its own
   production integration and needs a separately enforced approval gate.

This is a proposed configuration, not an active safeguard. Changing Builds
settings or permissions, adding a deployment token or GitHub protection, and
promoting a version require separate authorization. PR previews remain
non-production; no pipeline should independently redeploy the production Worker.

The Founder notification migration and feedback API change are coupled. The
currently deployed feedback API sends email directly and bypasses the database
pause; applying the migration while that API remains live can still duplicate
email. Conversely, deploying the API first does not repair the currently broken
database triggers. Plan and approve their coordinated rollout and verify it before
enabling email; neither change is deployed by this preparation.

References: [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/)
and [build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/).

# Deploy the dev copy (backoffice.nicolasdb.eu)

`claude/*` branches are work in progress, tried locally with `npm run dev`.
When a change needs a check online (a phone, a real origin for invitation
links), push it to the `dev` branch: CI checks it and deploys it to
<https://backoffice.nicolasdb.eu>, the dev copy. <https://test.nicolasdb.eu>,
where this copy first lived, now only redirects there (301).

Production is not this copy: it is the image instances on the Maps of Making
and Syntonie servers (`ghcr.io/nicolasdb/solid-backoffice`, pinned in each
instance's `.env`, see the [README](../../README.md)). CI deploys none of
them.

## Every time

```bash
git push origin HEAD:dev        # from the branch you want to try online
```

Then watch the run: `gh run watch` (from `dropbox-container`), or the
repository's Actions tab. The `deploy-test` job only runs on `dev`, after
`verify` and `pods` pass. It builds, writes `dist/id.jsonld`, copies
`dist/`, then checks that the page and `/id.jsonld` are served.

## Which build is live

Every page names its build in `<meta name="app-version">`: the app's
version, the commit, and the solid-kit-core version.

```bash
curl -s https://backoffice.nicolasdb.eu/ | grep app-version
# <meta name="app-version" content="solid-backoffice 0.6.0 · 50a9a12 · solid-kit-core 0.3.2">
```

The commit is the one CI built (`dev` after a merge). The line exists since
#68, after 0.6.0: an image instance shows it from the next release on, and
without the commit, since the image is built without `.git`.

CI copies `dist/` only. After a change to `docker-compose.yml` or
`deploy/nginx-site.conf`, push them by hand:

```bash
make vps-deploy TARGET=test
```

## How it is wired

- **On the server:** `/home/nicolas/solid-backoffice-test/`, container
  `solid-backoffice-test-web` on the `gateway` network. The names still say
  "test" from when it served test.nicolasdb.eu. Beside it,
  `/home/nicolas/solid-backoffice/` (`solid-backoffice-web`, `make vps-deploy`
  without `TARGET`) is the old production copy: no domain routes to it any
  more. `make vps-push` writes the `.env` that gives the container its name
  and domain.
- **The Client ID Document.** The dev copy serves `dist/` behind a stock
  nginx, not the image, so nothing writes `/id.jsonld` at start. CI writes it
  into `dist/` before copying (`deploy/docker-entrypoint.d/40-client-id.sh`
  with `PUBLIC_URL=https://backoffice.nicolasdb.eu/`). Without it the consent
  page shows a random client id instead of the app's address, and
  solid-kit-core never tries a silent switch to another provider: every
  switch would show a page.
- **The deploy key** can only write into the dev copy's `dist/`. Its line in
  the server's `authorized_keys` is
  `restrict,command="rrsync -wo /home/nicolas/solid-backoffice-test/dist" ssh-ed25519 …`:
  no shell, no other folder, no reading back.
- **GitHub, environment `test`:** secrets `TEST_DEPLOY_KEY` (the private key)
  and `TEST_KNOWN_HOSTS` (the server's host key, so CI refuses an impostor);
  variable `DEPLOY_HOST` (`128.140.72.105`).
- **The gateway** (`hetzner-gateway`) proxies `backoffice.nicolasdb.eu` to
  the container since 30 Nov 2026 (hetzner-gateway PR #1), and redirects
  `test.nicolasdb.eu` there. The first set-up, below, installed
  `deploy/gateway-16-test.conf` as `nginx/conf.d/16-test.conf` for
  test.nicolasdb.eu, with a dedicated certificate.
- **No secret in the build.** Everything in `dist/` is public; the deploy key
  is the only secret, and it lives in GitHub.

## Set it up once

How the copy was first installed, when it served test.nicolasdb.eu. Kept as
the record, and for a rebuild.

### 1. The dev copy on the server

```bash
make vps-deploy TARGET=test
```

### 2. The deploy key

Run on the laptop (the private key never touches the disk outside `$D`, and
goes to GitHub through `gh` in `dropbox-container`):

```bash
D=$(mktemp -d) && ssh-keygen -q -t ed25519 -N "" -C "github-actions solid-backoffice test deploy" -f $D/key
ssh hetzner "cp ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak && echo 'restrict,command=\"rrsync -wo /home/nicolas/solid-backoffice-test/dist\" $(cat $D/key.pub)' >> ~/.ssh/authorized_keys"
ssh-keyscan -t ed25519 128.140.72.105 > $D/known_hosts
distrobox enter dropbox-container -- sh -c "cd $PWD && gh secret set TEST_DEPLOY_KEY --env test < $D/key && gh secret set TEST_KNOWN_HOSTS --env test < $D/known_hosts && gh variable set DEPLOY_HOST --env test --body 128.140.72.105"
rm -rf $D
```

`gh secret set --env test` needs the `test` environment to exist; create it
first if it does not:
`distrobox enter dropbox-container -- gh api -X PUT repos/nicolasdb/solid-backoffice/environments/test`.

Check the restriction holds: `ssh -i <key> root@128.140.72.105 id` must fail
(before deleting `$D`), and a CI run must succeed.

### 3. The gateway entry

The certificate does not exist yet, and nginx refuses a config that names a
missing one — which would stop every site's reload. So in three steps, from
`hetzner-gateway` (installed as a single file, like `14-sportr.conf` and
`15-dashboard.conf`, not by `make vps-push`):

```bash
cp ../solid-backoffice/deploy/gateway-16-test.conf nginx/conf.d/16-test.conf
# 1. port 80 only, for the ACME challenge
awk '/^server \{/{n++} n==1' nginx/conf.d/16-test.conf | ssh hetzner "cat > /home/nicolas/hetzner-gateway/nginx/conf.d/16-test.conf"
ssh hetzner "docker exec nginx-gateway nginx -t && docker exec nginx-gateway nginx -s reload"
# 2. the certificate
ssh hetzner "certbot certonly --webroot -w /var/www/certbot -d test.nicolasdb.eu"
# 3. the whole file
scp nginx/conf.d/16-test.conf hetzner:/home/nicolas/hetzner-gateway/nginx/conf.d/16-test.conf
ssh hetzner "docker exec nginx-gateway nginx -t && docker exec nginx-gateway nginx -s reload"
curl -sI https://test.nicolasdb.eu | head -1
```

Then add the line to `services-registry.md` and commit `16-test.conf` in
`hetzner-gateway`.

### 4. The `dev` branch

```bash
git push origin HEAD:dev
```

# Convenience targets. Only long, multi-step or easy-to-forget commands live
# here — anything a single npm script already covers stays a npm script.
#
# The build is produced LOCALLY and only dist/ ships to the VPS: nothing is
# compiled there, so there is no node toolchain to maintain on the server.
#
# ── Per-app settings: change these and the rest follows ──────────────────────
APP         := solid-backoffice
REMOTE      := hetzner

# TARGET=test is the dev copy: folder and container still named "test", now
# served at backoffice.nicolasdb.eu (test.nicolasdb.eu only redirects there).
# The `dev` branch is deployed there by CI (.github/workflows/ci.yml); this
# target is for the first install and for compose or nginx changes, which CI
# does not push.
#
# TARGET=prod (the default) writes the old production copy: a folder and a
# container that no domain routes to any more. Production is the image
# instances on the Maps of Making and Syntonie servers, not deployed from here.
# Kept until that copy is removed; use TARGET=test.
TARGET ?= prod
ifeq ($(TARGET),test)
DOMAIN      := test.nicolasdb.eu
CONTAINER   := $(APP)-test-web
REMOTE_PATH := /home/nicolas/$(APP)-test
else
DOMAIN      := backoffice.nicolasdb.eu
CONTAINER   := $(APP)-web
REMOTE_PATH := /home/nicolas/$(APP)
endif

# What constitutes a deployment: the build, the compose file and the
# container's nginx config. Sources have no business on the VPS.
DEPLOY_PATHS := dist docker-compose.yml deploy

.DEFAULT_GOAL := help
.PHONY: help dev stop build check test verify audit clean vps-diff vps-push vps-deploy vps-logs vps-restart vps-ssh

help: ## Show this help
	@echo "$(APP)"
	@echo
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'
	@echo
	@echo "Deploy: $(DOMAIN) -> container $(CONTAINER) (gateway network)."
	@echo "Routing lives in hetzner-gateway; see deploy/gateway-vhost.conf.tmpl."
	@echo "TARGET=prod (default) reaches nothing any domain routes to; the dev copy is TARGET=test."

# ── Local ────────────────────────────────────────────────────────────────────

dev: ## Vite dev server (add --host to reach it from a phone on the LAN)
	npm run dev

# Matches this repo's own vite binary, so other projects' dev servers survive.
# `[v]ite` keeps the pattern from matching this very command line; the path
# starts at the repo's folder name because /home and /var/home are the same
# place on this machine and the processes may show either.
stop: ## Kill this repo's Vite dev servers left running in the background
	@pkill -f "/$(APP)/node_modules/.bin/[v]ite" && echo "Stopped." || echo "No dev server running."

build: ## Typecheck + production build into dist/
	npm run build

check: ## Typecheck only, no build
	npm run check

test: ## Unit tests
	npm test

audit: ## Design-system checks: contrast, token completeness, a11y affordances
	npm run audit

verify: ## Everything automated: typecheck + tests + audit
	npm run verify
	@echo
	@echo "Automated checks pass. Sign-in is NOT covered — see docs/manual-tests.md."

clean: ## Remove dist/
	rm -rf dist

# ── VPS ──────────────────────────────────────────────────────────────────────
# All of these run from the local machine, over SSH.

vps-diff: ## Show what a push would change on the VPS, writing nothing
	@rsync -avzn --delete $(DEPLOY_PATHS) $(REMOTE):$(REMOTE_PATH)/

vps-push: build ## Build, then rsync dist/ + compose + nginx config to the VPS (TARGET=test for the dev copy)
	@ssh $(REMOTE) "mkdir -p $(REMOTE_PATH) && printf 'CONTAINER=%s\nDOMAIN=%s\n' $(CONTAINER) $(DOMAIN) > $(REMOTE_PATH)/.env"
	rsync -avz --delete $(DEPLOY_PATHS) $(REMOTE):$(REMOTE_PATH)/
	@echo "Pushed to $(REMOTE):$(REMOTE_PATH)."

vps-deploy: vps-push ## Push, then (re)start the container
	ssh $(REMOTE) "cd $(REMOTE_PATH) && docker compose up -d"
	@echo "Deployed. Check: curl -sI https://$(DOMAIN) | head -1"

# dist/ is a bind mount, so a new build is served without a restart.
# This is only needed after changing deploy/nginx-site.conf.
vps-restart: ## Restart the container (needed after an nginx config change)
	ssh $(REMOTE) "cd $(REMOTE_PATH) && docker compose restart $(CONTAINER)"

vps-logs: ## Follow the container's logs
	ssh $(REMOTE) "docker logs $(CONTAINER) -f"

vps-ssh: ## Open an SSH session on the VPS
	ssh $(REMOTE)

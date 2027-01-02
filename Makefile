assets := index.html style.css scan.js app.js sw.js manifest.webmanifest icon.svg icon-512.png apple-touch-icon.png

DATASET ?= dataset
BIND ?= 127.0.0.1

.PHONY: build deploy gt gtserve ablate clean
build: clean
	mkdir dist
	cp $(addprefix src/,$(assets)) dist/

deploy: build
	@set -eu; \
	if git worktree list --porcelain | grep -qx 'branch refs/heads/gh-pages'; then \
		printf '%s\n' 'gh-pages is checked out in a worktree' >&2; exit 1; \
	fi; \
	tmp=$$(mktemp -d); \
	trap 'rm -rf "$$tmp"' EXIT; \
	export GIT_INDEX_FILE="$$tmp/index"; \
	git --work-tree=dist add -f -- $(assets); \
	tree=$$(git write-tree); \
	parent=$$(git rev-parse --verify -q refs/heads/gh-pages || :); \
	if test -n "$$parent" && test "$$tree" = "$$(git rev-parse "$$parent^{tree}")"; then \
		printf '%s\n' 'gh-pages is up to date'; exit 0; \
	fi; \
	commit=$$(git commit-tree "$$tree" $${parent:+-p "$$parent"} -m "Deploy $$(git rev-parse --short HEAD)"); \
	git update-ref -m 'make deploy' refs/heads/gh-pages "$$commit" "$$parent"

gt: build
	sed '/id="formats"/s|</div>|<button id="submitGT">Submit GT</button></div>|' src/index.html > dist/index.html
	sed 's/points = detect(preview)/&; detected = coordinates(points)/' src/app.js > dist/app.js
	cat tools/gt.js >> dist/app.js
	sed "s/static-v1/static-gt-v1/" src/sw.js > dist/sw.js

gtserve: gt
	python3 tools/server.py --bind "$(BIND)"

ablate: node_modules/.ablate-ready
	node tools/ablate.js "$(DATASET)"

node_modules/.ablate-ready: package.json package-lock.json
	npm ci --include=dev
	touch $@

clean:
	rm -rf dist

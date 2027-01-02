assets := index.html style.css scan.js app.js sw.js manifest.webmanifest icon.svg icon-512.png apple-touch-icon.png

DATASET ?= dataset
BIND ?= 127.0.0.1

.PHONY: build gt gtserve ablate clean
build: clean
	mkdir dist
	cp $(addprefix src/,$(assets)) dist/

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

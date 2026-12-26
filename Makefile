# Modified by Tiago Santos since 2026-10-09 (see NOTICE).
# Basic Makefile

# Identity of the build. The source holds the public one.
UUID_NAMESPACE = tiagosantosvdl.github.io
PACKAGE = gnome-shell-extension-dash-to-panel-tiagosantosvdl
PROJECT_URL = https://github.com/tiagosantosvdl/gnome-shell-extension-dash-to-panel
RELEASE_URL = $(PROJECT_URL)/releases/tag/
PACKAGE_FLAGS = --zip
UUID = dash-to-panel@$(UUID_NAMESPACE)

# Write the identity of the build into the built files.
define SET_IDENTITY
find $(1) -type f \( -name '*.js' -o -name '*.json' -o -name '*.ui' -o -name '*.xml' \) -exec sed -i \
	-e 's|@tiagosantosvdl\.github\.io|@$(UUID_NAMESPACE)|g' \
	-e 's|https://github\.com/tiagosantosvdl/gnome-shell-extension-dash-to-panel|$(PROJECT_URL)|g' {} +
glib-compile-schemas --strict $(1)/schemas
endef

MODULES = src/*.js src/stylesheet.css metadata.json COPYING NOTICE README.md
UI_MODULES = ui/*.ui
IMAGES = ./* ../media/design/svg/dash-to-panel-logo-light.svg

TOLOCALIZE = src/extension.js src/prefs.js src/appIcons.js src/taskbar.js
MSGSRC = $(wildcard po/*.po)
ifeq ($(strip $(DESTDIR)),)
	INSTALLTYPE = local
	INSTALLBASE = $(HOME)/.local/share/gnome-shell/extensions
else
	INSTALLTYPE = system
	INSTALLBASE = $(DESTDIR)/usr/share/gnome-shell/extensions
	SHARE_PREFIX = $(DESTDIR)/usr/share
endif
INSTALLNAME = $(UUID)

# VERSION is the integer extension version, defaulting to metadata.json; it is
# also the release version (tag v<VERSION>, Debian version <VERSION>).
# Development builds also record the current commit SHA1.
ifdef VERSION
    ifdef TARGET
		FILESUFFIX = _v$(VERSION)_$(TARGET)
	else
		FILESUFFIX = _v$(VERSION)
	endif
else
	VERSION = $(shell python3 -c 'import json; print(json.load(open("metadata.json"))["version"])')
	COMMIT = $(shell git rev-parse HEAD)
	FILESUFFIX =
endif

all: extension

clean:
	rm -f ./schemas/gschemas.compiled

extension: ./schemas/gschemas.compiled $(MSGSRC:.po=.mo)

./schemas/gschemas.compiled: ./schemas/org.gnome.shell.extensions.dash-to-panel.gschema.xml
	glib-compile-schemas ./schemas/

potfile: ./po/dash-to-panel.pot

mergepo: potfile
	for l in $(MSGSRC); do \
		msgmerge -U $$l ./po/dash-to-panel.pot; \
	done;

./po/dash-to-panel.pot: $(TOLOCALIZE)
	mkdir -p po
	xgettext -k_ -kN_ -o po/dash-to-panel.pot --package-name "Dash To Panel" $(TOLOCALIZE) --from-code=UTF-8

	for l in $(UI_MODULES) ; do \
		intltool-extract --type=gettext/glade $$l; \
		xgettext -k_ -kN_ -o po/dash-to-panel.pot $$l.h --join-existing --from-code=UTF-8; \
		rm -rf $$l.h; \
	done;

	sed -i -e 's/&\#10;/\\n/g' po/dash-to-panel.pot

./po/%.mo: ./po/%.po
	msgfmt -c $< -o $@

install: install-local

install-local: _build
	rm -rf $(INSTALLBASE)/$(INSTALLNAME)
	mkdir -p $(INSTALLBASE)/$(INSTALLNAME)
	cp -r ./_build/* $(INSTALLBASE)/$(INSTALLNAME)/
ifeq ($(INSTALLTYPE),system)
	rm -r $(INSTALLBASE)/$(INSTALLNAME)/schemas $(INSTALLBASE)/$(INSTALLNAME)/locale
	mkdir -p $(SHARE_PREFIX)/glib-2.0/schemas $(SHARE_PREFIX)/locale
	cp -r ./schemas/*gschema.* $(SHARE_PREFIX)/glib-2.0/schemas
	cp -r ./_build/locale/* $(SHARE_PREFIX)/locale
endif
	-rm -fR _build
	echo done

zip-file: _build
	cd _build ; \
	zip -qr "$(UUID)$(FILESUFFIX).zip" .
	mv _build/$(UUID)$(FILESUFFIX).zip ./
	-rm -fR _build

_build: all
	-rm -fR ./_build
	mkdir -p _build
	cp $(MODULES) _build
	mkdir -p _build/ui
	cp $(UI_MODULES) _build/ui

	mkdir -p _build/img
	cd img ; cp $(IMAGES) ../_build/img/
	mkdir -p _build/schemas
	cp schemas/*.xml _build/schemas/
	cp schemas/gschemas.compiled _build/schemas/
	mkdir -p _build/locale
	for l in $(MSGSRC:.po=.mo) ; do \
		lf=_build/locale/`basename $$l .mo`; \
		mkdir -p $$lf; \
		mkdir -p $$lf/LC_MESSAGES; \
		cp $$l $$lf/LC_MESSAGES/dash-to-panel.mo; \
	done;
ifneq ($(and $(COMMIT),$(VERSION)),)
	sed -i 's/"version": [[:digit:]][[:digit:]]*/"version": $(VERSION),\n"commit": "$(COMMIT)"/'  _build/metadata.json;
else ifneq ($(VERSION),)
	sed -i 's/"version": [[:digit:]][[:digit:]]*/"version": $(VERSION)/'  _build/metadata.json;
endif
	$(call SET_IDENTITY,_build)

# Debian package and checksums in dist/, without installing.
.PHONY: release test _build
release: _build
	python3 scripts/package-release.py --build-dir _build --uuid $(UUID) --package $(PACKAGE) \
		--url $(PROJECT_URL) --release-url $(RELEASE_URL) $(PACKAGE_FLAGS)

# At most 1 GB per process and 5 minutes; tests/js_test.py has its own, shorter limit.
test:
	prlimit --data=1073741824 timeout --kill-after=10 300 python3 -B -m unittest discover -s tests -p '*test.py'

# Settings of a checkout that builds with another identity. Last, so that they win and
# the default target stays the same.
-include .gitlab/internal.mk

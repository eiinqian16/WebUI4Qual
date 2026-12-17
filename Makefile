include $(TOPDIR)/rules.mk

PKG_NAME:=webUI
PKG_RELEASE:=1

PKG_SOURCE_PROTO:=git
PKG_SOURCE_URL:=https://github.com/eiinqian16/WebUI4Qual.git
PKG_SOURCE_VERSION:=airion-ui
PKG_SOURCE_SUBDIR:=$(PKG_NAME)-$(PKG_SOURCE_VERSION)
PKG_SOURCE:=$(PKG_SOURCE_SUBDIR).tar.gz
PKG_MIRROR_HASH:=skip

include $(INCLUDE_DIR)/package.mk

define Package/webUI
	SECTION:=web
	CATEGORY:=Web Interface
	TITLE:=Web UI
	DEPENDS:=+uhttpd +luci-base +uclient-fetch +libustream-openssl +usign +ca-bundle
endef

define Build/Prepare
	$(TAR) -C $(PKG_BUILD_DIR) -xzf $(DL_DIR)/$(PKG_SOURCE)
	if [ -d "$(PKG_BUILD_DIR)/webUI-airion-ui" ]; then \
		find $(PKG_BUILD_DIR)/webUI-airion-ui/ -mindepth 1 -maxdepth 1 -exec mv {} $(PKG_BUILD_DIR)/ \; ; \
		rmdir $(PKG_BUILD_DIR)/webUI-airion-ui; \
	fi
endef

define Build/Compile
	@echo "=== DEBUG: Checking for model file ==="
	@ls -la $(PKG_BUILD_DIR)/ov/ || echo "ov directory not found"
	@# One firmware version: VERSION (semver, also /etc/clourney_version used
	@# by clourney-ota). The build timestamp is only a build ID, in fw_build.
	@/bin/bash -c ' \
		FW_VERSION=`cat $(PKG_BUILD_DIR)/VERSION 2>/dev/null | tr -d "\n\r "`; \
		if [ -z "$$$$FW_VERSION" ]; then echo "ERROR: VERSION file missing or empty" >&2; exit 1; fi; \
		echo "$$$$FW_VERSION" > $(PKG_BUILD_DIR)/ov/fw_version; \
		date +%Y%m%d-%H%M > $(PKG_BUILD_DIR)/ov/fw_build; \
	'
	@echo "=== DEBUG: fw_version / fw_build ==="
	@cat $(PKG_BUILD_DIR)/ov/fw_version $(PKG_BUILD_DIR)/ov/fw_build
endef

define Package/webUI/install
	$(INSTALL_DIR) $(1)/etc/hotplug.d/net/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/hotplug/99-acktimeout $(1)/etc/hotplug.d/net/
	chmod +x $(1)/etc/hotplug.d/net/99-acktimeout
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/hotplug/30-ap-isolation $(1)/etc/hotplug.d/net/
	chmod +x $(1)/etc/hotplug.d/net/30-ap-isolation
	$(INSTALL_DIR) $(1)/etc/hotplug.d/iface/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/hotplug/90-wifi-country $(1)/etc/hotplug.d/iface/
	chmod +x $(1)/etc/hotplug.d/iface/90-wifi-country

	$(INSTALL_DIR) $(1)/etc/config/
	$(INSTALL_DIR) $(1)/etc/init.d/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/init/acktimeout $(1)/etc/init.d/
	chmod +x $(1)/etc/init.d/acktimeout
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/init/ota-setup $(1)/etc/init.d/
	chmod +x $(1)/etc/init.d/ota-setup

	$(INSTALL_DIR) $(1)/usr/sbin/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/sbin/clourney-ota $(1)/usr/sbin/
	chmod +x $(1)/usr/sbin/clourney-ota
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/sbin/ap-isolation-apply $(1)/usr/sbin/
	chmod +x $(1)/usr/sbin/ap-isolation-apply
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/sbin/wifi-country-auto $(1)/usr/sbin/
	chmod +x $(1)/usr/sbin/wifi-country-auto

	$(INSTALL_DIR) $(1)/lib/upgrade/keep.d/
	$(CP) $(PKG_BUILD_DIR)/sysupgrade-keep.d/clourney $(1)/lib/upgrade/keep.d/clourney

	$(CP) $(PKG_BUILD_DIR)/VERSION $(1)/etc/clourney_version

	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(CP) $(PKG_BUILD_DIR)/98-default-uhttpd $(1)/etc/uci-defaults
	
	$(INSTALL_DIR) $(1)/usr/bin/
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/*.sh $(1)/usr/bin/
	chmod +x $(1)/usr/bin/*.sh
	
	$(INSTALL_DIR) $(1)/etc/ui-config
	$(CP) $(PKG_BUILD_DIR)/ui-config/* $(1)/etc/ui-config/

	$(INSTALL_DIR) $(1)/www/webUI/
	$(CP) $(PKG_BUILD_DIR)/css $(1)/www/webUI/
	$(CP) $(PKG_BUILD_DIR)/js $(1)/www/webUI/
	$(CP) $(PKG_BUILD_DIR)/logo $(1)/www/webUI/
	$(CP) $(PKG_BUILD_DIR)/README.md $(1)/www/webUI/
	$(CP) $(PKG_BUILD_DIR)/*.html $(1)/www/webUI/
	$(INSTALL_DIR) $(1)/etc/init.d/
	$(CP) $(PKG_BUILD_DIR)/login $(1)/etc/init.d/login
	$(INSTALL_DIR) $(1)/www/webUI/cgi-bin/
	$(CP) $(PKG_BUILD_DIR)/cgi-bin/* $(1)/www/webUI/cgi-bin/
	chmod +x $(1)/www/webUI/cgi-bin/*
	
	$(INSTALL_DIR) $(1)/www/webUI/ov/
	$(CP) $(PKG_BUILD_DIR)/ov/* $(1)/www/webUI/ov/
	
	$(INSTALL_DIR) $(1)/www/webUI/db/
	$(CP) $(PKG_BUILD_DIR)/db/* $(1)/www/webUI/db/

	$(INSTALL_DIR) $(1)/www/webUI/lang/
	$(CP) $(PKG_BUILD_DIR)/lang/* $(1)/www/webUI/lang/

	$(CP) $(1)/www/webUI/ov/fw_version $(BIN_DIR)/
	$(CP) $(1)/www/webUI/ov/fw_build $(BIN_DIR)/
endef

$(eval $(call BuildPackage,webUI))

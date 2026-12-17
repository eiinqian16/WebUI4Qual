let loadedScripts = {};
let currentSection = null;

let cellularAvailable = null;
let modemVariant = 'single';

function checkCellularAvailable() {
    return fetch('/modem_model', { cache: 'no-store' })
        .then(response => response.ok ? response.text() : '')
        .then(text => text.trim().length > 0)
        .catch(() => false);
}

// Defaults to 'single' whenever /modem_variant is missing/unreadable, which is
// the case on every unit that predates dual-modem hardware support.
function checkModemVariant() {
    return fetch('/modem_variant', { cache: 'no-store' })
        .then(response => response.ok ? response.text() : '')
        .then(text => text.trim() === 'dual' ? 'dual' : 'single')
        .catch(() => 'single');
}

function applyCellularNavVisibility(available) {
    let item = document.getElementById('cellularNavItem');
    if (item) item.style.display = available ? '' : 'none';
}

function loadDeviceModelName() {
    return fetch('/ov/model', { cache: 'no-store' })
        .then(response => response.ok ? response.text() : '')
        .then(model => model.trim())
        .catch(() => '')
        .then(model => {
            if (!model) {
                return fetch('/cgi-bin/extract_system_info.sh', { cache: 'no-store' })
                    .then(response => response.ok ? response.json() : {})
                    .then(data => data.model || '')
                    .catch(() => '');
            }
            return model;
        })
        .then(model => {
            if (model) {
                window.currentDeviceModel = model;
                const tagline = document.getElementById('sidebar-brand-model') || document.querySelector('.brand-tagline');
                if (tagline) tagline.textContent = model;
                const footerVal = document.getElementById('sidebar-device-model') || document.querySelector('.sidebar-footer .status-val');
                if (footerVal) footerVal.textContent = model;
                const heroVal = document.getElementById('hero-model-val');
                if (heroVal) {
                    heroVal.textContent = model;
                } else {
                    const heroModel = document.getElementById('hero-model-spec');
                    if (heroModel) heroModel.textContent = `${t('overview.hero_model_label')} ${model}`;
                }
                const routerBadge = document.getElementById('router-badge-model');
                if (routerBadge) routerBadge.textContent = model;
                const inspectorModel = document.getElementById('router-info-model');
                if (inspectorModel) inspectorModel.textContent = `Airion ${model}`;
            }
            return model;
        });
}

function loadSidebarOs() {
    return fetch('/cgi-bin/extract_system_info.sh', { cache: 'no-store' })
        .then(response => response.ok ? response.json() : {})
        .catch(() => ({}))
        .then(data => {
            const osVal = document.getElementById('sidebar-os-val');
            if (osVal) osVal.textContent = [data.host, data.release].filter(Boolean).join(' ') || 'N/A';
        });
}

function changeLanguage(lang) {
    let select = document.getElementById('langSelect');
    if (select) select.disabled = true;

    i18n.setLanguage(lang).then(() => {
        let sectionToReload = currentSection;
        currentSection = null;
        updateBreadcrumbs(sectionToReload || 'overview');
        loadSection(sectionToReload || 'overview');
    }).finally(() => {
        if (select) select.disabled = false;
    });
}

function loadSection(section) {
    if (currentSection === section) {
        console.log(`Section ${section} already loaded, skipping...`);
        return;
    }
    currentSection = section;

    fetch(section + '.html')
        .then(response => response.text())
        .then(html => i18n.init().then(() => html))
        .then(html => {
            let mainContent = document.querySelector('#main-content');
            if (!mainContent) {
                console.error('Error: #main-content not found');
                return;
            }
            // Hidden until this section's own stylesheet has loaded - see revealSectionWhenStyled()
            const loadToken = ++sectionLoadToken;
            mainContent.classList.add('section-loading');
            // whole document: a page stylesheet can also restyle the sidebar / top bar
            document.documentElement.classList.add('section-settling');
            mainContent.innerHTML = html;
            i18n.applyTranslations(mainContent);

            // Execute any inline scripts in the loaded section HTML
            mainContent.querySelectorAll('script').forEach(oldScript => {
                const newScript = document.createElement('script');
                Array.from(oldScript.attributes).forEach(attr => newScript.setAttribute(attr.name, attr.value));
                newScript.appendChild(document.createTextNode(oldScript.innerHTML));
                oldScript.parentNode.replaceChild(newScript, oldScript);
            });

            revealSectionWhenStyled(mainContent, loadToken);

            if (section === 'overview') {
                if (typeof loadDeviceModelName === 'function') {
                    loadDeviceModelName();
                }
                loadScript('js/process_json.js', () => {
                    fetchSysStats();
                });
            }
            
            setTimeout(() => {
                if (section === 'wireless') {
                    loadScript('js/wireless.js', () => {
                        if (typeof getConfig === 'function') {
                            getConfig();
                            fetchAssociatedStations();
                            if (!window.associatedStationsInterval) {
                                window.associatedStationsInterval = setInterval(fetchAssociatedStations, 5000);
                            }

                            if (!window.wifiInfoInterval) {
                                console.log("Starting wifiInfoInterval...");
                                window.wifiInfoInterval = setInterval(() => getConfig(true), 5000);
                            } else {
                                console.log("wifiInfoInterval already exists");
                            }
                        } else {
                            console.error("Error: getConfig is not defined after loading wireless.js");
                        }
                    });
                } else {
                    if (window.associatedStationsInterval) {
                        clearInterval(window.associatedStationsInterval);
                        window.associatedStationsInterval = null;
                    }

                    if (window.wifiInfoInterval) {
                        clearInterval(window.wifiInfoInterval);
                        window.wifiInfoInterval = null;
                    }
                }

                if (section === 'ezmesh') {
		    console.log("Loading EZMesh section...");
		    
		 // Debug: Check what's in the HTML before we load scripts
		fetch(section + '.html')
		    .then(response => response.text())
		    .then(html => {
			console.log("EZMesh HTML content length:", html.length);
			console.log("Contains toggleController:", html.includes('toggleController'));
			console.log("Contains toggleAgent:", html.includes('toggleAgent'));
			console.log("Contains startBtn:", html.includes('startBtn'));
		    });

		// Force reload the script to ensure fresh initialization
		const existingScript = document.querySelector('script[src*="ezmesh.js"]');
		if (existingScript) {
			existingScript.remove();
		}
		    
		// Add timestamp to bypass cache
		const scriptSrc = 'js/ezmesh.js?' + new Date().getTime();
		    
		loadScript(scriptSrc, () => {
			console.log("EZMesh script loaded, waiting for DOM...");
			
			let attempts = 0;
			
			function tryInitialize() {
				attempts++;
				console.log(`EZMesh initialization attempt ${attempts}`);
			    
				// Debug: Check if elements exist in DOM
				const elements = {
					toggleController: document.getElementById("toggleController"),
					toggleAgent: document.getElementById("toggleAgent"),
					startBtn: document.getElementById("startBtn")
				};
				console.log("Elements found:", elements);
			    
				if (typeof initEzmesh === 'function') {
					const success = initEzmesh();
					if (success) {
						console.log("EZMesh initialized successfully on attempt", attempts);
				    
					setTimeout(() => {
						console.log("Testing elements after initialization:");
						console.log("toggleController:", document.getElementById("toggleController"));
						console.log("toggleAgent:", document.getElementById("toggleAgent"));
						console.log("startBtn disabled:", document.getElementById("startBtn").disabled);
					}, 500);
						return;
					}
				}
			    
				if (attempts < 10) {
					setTimeout(tryInitialize, 200);
				} else {
					console.error("EZMesh failed to initialize after 10 attempts");
				}
			}
			
			setTimeout(tryInitialize, 100);
		});
			}
                if (section === 'cellular') {
                    loadScript('js/cellular.js', () => {
                        checkModemVariant().then(variant => {
                            modemVariant = variant;
                            initCellularPage(variant);
                        });
                    });
                }
            
                if (section === 'advanced') {
                    loadScript('js/advanced.js', () => {
                        initAckTimeout();
                        console.log('test acktimeout test');
                        initAdvanced();
                        initApIsolation();
                        initGamingMode();
                        openDenyList();
                    });
                }
                
                if (section === 'lan_stat') {
                    loadScript('js/process_json.js', () => {
                        fetchLanStatus();
                        fetchWanStatus();
                        fetchOthStatus();
                        if (!window.lanStatInterval) {
                            window.lanStatInterval = setInterval(refreshStatus, 5000);
                        }
                    });
                } else {
                    if (window.lanStatInterval) {
                        clearInterval(window.lanStatInterval);
                        window.lanStatInterval = null;
                    }
                }
                
                if (section === 'lan_config') {
                    loadScript('js/lan_configure.js', () => {
                        getCurLanIf();
                        getCurWanIf();
                    });
                }
                
                if (section === 'dhcp') {
                    loadScript('js/dhcp_config.js', () => {
                        fetchCurDhcpConfig();
                        fetchDchpClient();
                    });
                }
                
                if (section === 'factory_reset') {
                    loadScript('js/system.js', () => {});
                }
                
                if (section === 'restore_config') {
                    loadScript('js/restore_config.js', () => {});
                }

                if (section === 'firmware_update') {
                    loadScript('js/firmware_update.js', () => { initFirmwareUpdatePage(); });
                }
                
                if (section === 'system_log') {
                    loadScript('js/system_log.js', () => {
                        loadTime();
                        loadPage();
                    });
                }
                
                if (section === 'eco') {
                    loadScript('js/eco_mode.js', () => {
                        loadPowerMode();
                        initEcoAdvanced();
                    });
                }

                if (section === 'time') {
                    loadScript('js/time.js', () => {
                        showTimeConfig();
                    });
                }
                
                if (section === 'user') {
                    loadScript('js/user.js', () => {
                        getCred();
                    });
                }
            }, 100);
        })
        .catch(err => {
            console.error('Error loading section:', err);
            // never leave the content area hidden after a failed load
            const mainContent = document.querySelector('#main-content');
            if (mainContent) mainContent.classList.remove('section-loading');
            document.documentElement.classList.remove('section-settling');
        });
}

// Section pages carry their own <link rel="stylesheet">, which only starts
// loading once the HTML is inserted. Until it arrives the page renders with the
// global styles alone, and when it lands every element with a CSS transition
// (buttons, switches, chips...) animates to its styled look - visible only when
// the sheet was not already cached, hence "sometimes there are transitions".
// Keep the section hidden until its stylesheets load (capped at 1.5s), then show
// it with transitions off for a moment so the first data-driven state changes
// (switches set after a fetch) don't animate either.
let sectionLoadToken = 0;

function revealSectionWhenStyled(container, token) {
    const sheets = Array.from(container.querySelectorAll('link[rel="stylesheet"]')).map(link =>
        link.sheet ? Promise.resolve() : new Promise(resolve => {
            link.addEventListener('load', resolve, { once: true });
            link.addEventListener('error', resolve, { once: true });
        })
    );
    const cap = new Promise(resolve => setTimeout(resolve, 1500));

    Promise.race([Promise.all(sheets), cap]).then(() => {
        if (token !== sectionLoadToken) return; // a newer section has started loading
        requestAnimationFrame(() => {
            if (token !== sectionLoadToken) return;
            container.classList.remove('section-loading');
            setTimeout(() => {
                if (token === sectionLoadToken) document.documentElement.classList.remove('section-settling');
            }, 800);
        });
    });
}

function logout() {
    let sessionID = sessionStorage.getItem("sessionID");

    fetch("/cgi-bin/logout.sh", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `session_id=${encodeURIComponent(sessionID)}`
    })
    .then(() => {
        sessionStorage.clear();
        window.location.href = "login.html"; 
    })
    .catch(error => {
        console.error("Logout Error:", error);
    });
}

function loadScript(src, callback) {
    // Check if already loaded
    if (loadedScripts[src]) {
        console.log(`Script ${src} already loaded, executing callback...`);
        if (callback) callback();
        return;
    }
    
    // Check if script tag already exists in DOM
    let existingScript = document.querySelector(`script[src="${src}"]`);
    if (existingScript) {
        console.log(`Script tag for ${src} already exists`);
        loadedScripts[src] = true;
        if (callback) callback();
        return;
    }
    
    let script = document.createElement('script');
    script.src = src;
    script.onload = () => {
        loadedScripts[src] = true;
        console.log(`Loaded script: ${src}`);
        if (callback) callback();
    };
    script.onerror = () => {
        console.error(`Failed to load script: ${src}`);
        delete loadedScripts[src]; // Allow retry on error
    };
    document.body.appendChild(script);
}

// Breadcrumb titles are translation keys - mostly the sidebar labels, so the
// breadcrumb matches the menu item that was clicked.
const SECTION_TITLES = {
    overview: "nav.overview",
    wireless: "nav.wireless_settings",
    ezmesh: "nav.ezmesh_settings",
    cellular: "nav.cellular_settings",
    advanced: "nav.advanced",
    lan_stat: "breadcrumb.network_status",
    lan_config: "nav.lan_wan",
    dhcp: "nav.dhcp",
    factory_reset: "nav.reset_reboot",
    restore_config: "nav.backup_restore",
    firmware_update: "nav.firmware_upgrade",
    system_log: "nav.system_log",
    eco: "nav.eco_mode",
    time: "nav.time",
    user: "nav.administration"
};

const DROPDOWN_ANIM_MS = 240;
const DROPDOWN_ANIM_PROPS = ["height", "paddingTop", "paddingBottom", "marginTop", "marginBottom", "opacity"];
const DROPDOWN_COLLAPSED = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px", opacity: "0" };

// .show is the source of truth (display stays "block" while a group animates closed)
function isDropdownOpen(el) {
    return el.classList.contains("show");
}

function clearDropdownAnim(el) {
    clearTimeout(el._dropdownTimer);
    el._dropdownTimer = null;
    DROPDOWN_ANIM_PROPS.forEach(p => { el.style[p] = ""; });
    el.style.overflow = "";
    el.style.transition = "";
}

function dropdownBox(el) {
    const cs = getComputedStyle(el);
    return {
        paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom,
        marginTop: cs.marginTop, marginBottom: cs.marginBottom,
        opacity: cs.opacity
    };
}

// Opens/closes a sidebar group: slides its height (padding and margin too,
// so nothing jumps at the end) and fades it. When one group opens while
// another closes both run together, so the items below glide into place.
// .dropdownContent is box-sizing: border-box (sidebar.css), so height
// includes the padding.
function setDropdownOpen(el, open) {
    const trigger = el.previousElementSibling;
    if (trigger && trigger.classList.contains("sidebar-dropdown")) {
        trigger.classList.toggle("open", open);
    }

    // Current on-screen size, which may be mid-animation
    const visible = el.getClientRects().length > 0;
    const from = visible ? Object.assign({ height: el.offsetHeight + "px" }, dropdownBox(el)) : DROPDOWN_COLLAPSED;

    clearDropdownAnim(el);
    el.classList.toggle("show", open);
    el.style.display = open ? "block" : "none";

    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sidebar = el.closest(".sidebar");
    if (reduceMotion || !sidebar || !sidebar.getClientRects().length || (!open && !visible)) return;

    // Natural open size, measured with the stylesheet values
    el.style.display = "block";
    const to = open ? Object.assign({ height: el.scrollHeight + "px" }, dropdownBox(el), { opacity: "1" }) : DROPDOWN_COLLAPSED;

    el.style.overflow = "hidden";
    DROPDOWN_ANIM_PROPS.forEach(p => { el.style[p] = from[p]; });
    void el.offsetHeight; // commit the start values before transitioning
    el.style.transition = DROPDOWN_ANIM_PROPS
        .map(p => p.replace(/[A-Z]/g, c => "-" + c.toLowerCase()) + " " + DROPDOWN_ANIM_MS + "ms cubic-bezier(0.4, 0, 0.2, 1)")
        .join(", ");
    DROPDOWN_ANIM_PROPS.forEach(p => { el.style[p] = to[p]; });

    // Timer rather than transitionend: transitions are switched off while a
    // section is settling (html.section-settling), so transitionend may never fire.
    el._dropdownTimer = setTimeout(() => {
        clearDropdownAnim(el);
        el.style.display = open ? "block" : "none";
    }, DROPDOWN_ANIM_MS + 30);
}

// Accordion: opening a sidebar group closes the others, so only one group
// is expanded at a time.
function openOnlyDropdown(el) {
    document.querySelectorAll(".sidebar .dropdownContent").forEach(other => {
        if (other !== el && isDropdownOpen(other)) setDropdownOpen(other, false);
    });
    if (!isDropdownOpen(el)) setDropdownOpen(el, true);
}

function toggleDropdown(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (isDropdownOpen(el)) {
        setDropdownOpen(el, false);
    } else {
        openOnlyDropdown(el);
    }
}

function updateBreadcrumbs(section) {
    const bc = document.getElementById("breadcrumb-current");
    if (!bc) return;
    // Wait for the language file so t() does not return the raw key on first load
    i18n.init().then(() => {
        bc.textContent = SECTION_TITLES[section] ? t(SECTION_TITLES[section]) : section.charAt(0).toUpperCase() + section.slice(1);
    });
}

function showSection(section) {
    if (!section || section.trim() === "") {
        console.warn("showSection received empty section, defaulting to overview");
        section = "overview";
    }

    if (section === "cellular" && cellularAvailable === false) {
        console.warn("No cellular modem detected on this unit, redirecting away from cellular section");
        section = "overview";
    }

    let currentHash = location.hash.replace("#", "") || "overview";
    
    console.log("Loading section:", section);

    if (currentHash !== section) {
        history.pushState(null, "", `#${section}`);
    }

    updateBreadcrumbs(section);
    loadSection(section);

    document.querySelectorAll(".sidebar ul li").forEach(item => {
        item.classList.remove("active");
    });

    let currentItem = document.querySelector(`[onclick*="showSection('${section}')"]`);
    if (currentItem) {
        currentItem.classList.add("active");
        const parentDropdown = currentItem.closest(".dropdownContent");
        if (parentDropdown) {
            openOnlyDropdown(parentDropdown);
        }
    }
}

window.redirectToAccessControl = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }

    console.log("Navigation triggered to Access Control");

    // 1. Call your existing page switcher
    if (typeof showSection === 'function') {
        showSection('advanced');
    }

    // 2. Scroll and Render
    setTimeout(() => {
        const section = document.getElementById('accessControl');
        if (section) {
            section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            
            // Re-run the list fetcher we built earlier
            if (typeof renderDenyList === 'function') {
                renderDenyList();
            }
        }
    }, 150);
};

window.redirectToTime = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }

    console.log("Navigation triggered to Time");

    if (typeof showSection === 'function') {
        showSection('time');
    }

    setTimeout(() => {
        const section = document.getElementById('time-container');
        if (section) {
            section.scrollIntoView({ behavior: 'smooth', block: 'start' });

            if (typeof showTimeConfig === 'function') {
                showTimeConfig();
            }
        }
    }, 150);
};

// CONSOLIDATED DOMContentLoaded - Only ONE listener now!
document.addEventListener("DOMContentLoaded", () => {
    i18n.init().then(() => {
        let select = document.getElementById('langSelect');
        if (select) select.value = i18n.currentLang;
    });

    // Load device model from ov/model dynamically
    loadDeviceModelName();
    loadSidebarOs();

    // Kick off cellular hardware detection in parallel with session validation below.
    const cellularCheckPromise = checkCellularAvailable();

    // Session check
    let sessionID = sessionStorage.getItem("sessionID");

    if (!sessionID) {
        window.location.href = "login.html";
        return;
    }

    fetch("/cgi-bin/check_session.sh", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `session_id=${encodeURIComponent(sessionID)}`
    })
    .then(response => response.json())
    .then(data => {
        if (data.status !== "Valid") {
            sessionStorage.clear();
            window.location.href = "login.html";
            return;
        }

        return cellularCheckPromise.then(available => {
            cellularAvailable = available;
            applyCellularNavVisibility(available);

            // Only load section after session is validated
            let section = location.hash.replace("#", "") || "overview";

            if (!section || section.trim() === "") {
                console.warn("DOMContentLoaded detected empty section, defaulting to overview");
                section = "overview";
                history.replaceState(null, "", "#overview");
            }

            if (section === "cellular" && !available) {
                console.warn("No cellular modem detected on this unit, defaulting to overview");
                section = "overview";
                history.replaceState(null, "", "#overview");
            }

            updateBreadcrumbs(section);
            loadSection(section);
            scheduleFirmwareUpdateNotice();

            let currentItem = document.querySelector(`[onclick="showSection('${section}');"]`);
            if (currentItem) {
                currentItem.classList.add("active");
            }
        });
    })
    .catch(error => {
        console.error("Error:", error);
        sessionStorage.clear();
        window.location.href = "login.html";
    });

});

// ---- Firmware update notice after login --------------------------------
// Runs the same OTA check as the Firmware page, in the background a few
// seconds after the first page loads (the check fetches and verifies the
// signed manifest, so it must not hold up login). Once per login session:
// the result is kept in sessionStorage, and a dismissed notice stays hidden
// until the next login. Any failure (offline, OTA not configured, no
// ota.cgi) is silently ignored.
const OTA_NOTICE_KEY = "otaNoticeResult";
const OTA_NOTICE_DISMISSED_KEY = "otaNoticeDismissed";

function scheduleFirmwareUpdateNotice() {
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(OTA_NOTICE_KEY) || "null"); } catch (e) { cached = null; }
    if (cached) {
        applyFirmwareUpdateNotice(cached);
        return;
    }

    setTimeout(() => {
        const sid = sessionStorage.getItem("sessionID") || "";
        fetch(`/cgi-bin/ota.cgi?action=check&session_id=${encodeURIComponent(sid)}`, { cache: "no-store" })
            .then(r => r.ok ? r.text() : "")
            .then(text => {
                let data = null;
                try { data = JSON.parse(text); } catch (e) { return; }
                if (!data || !data.phase || data.phase === "error") return;
                const result = { phase: data.phase, latest: data.latest || "" };
                try { sessionStorage.setItem(OTA_NOTICE_KEY, JSON.stringify(result)); } catch (e) { /* storage unavailable */ }
                applyFirmwareUpdateNotice(result);
            })
            .catch(() => { /* no notice */ });
    }, 3000);
}

function applyFirmwareUpdateNotice(result) {
    if (!result || result.phase !== "available") return;

    // Dot on the Firmware Upgrade menu item and its (possibly collapsed) System group
    const navItem = document.getElementById("nav-firmware_update");
    if (navItem) {
        navItem.classList.add("has-update");
        const group = navItem.closest(".dropdownContent");
        const groupHeader = group && group.previousElementSibling;
        if (groupHeader && groupHeader.classList.contains("sidebar-dropdown")) {
            groupHeader.classList.add("has-update");
        }
    }

    let dismissed = null;
    try { dismissed = sessionStorage.getItem(OTA_NOTICE_DISMISSED_KEY); } catch (e) { dismissed = null; }
    if (dismissed === (result.latest || "available")) return;
    if (document.getElementById("ota-banner")) return;

    // Slide-down banner directly under the top bar, spanning the content area
    i18n.init().then(() => {
        const header = document.querySelector(".top-header");
        if (!header) return;

        const banner = document.createElement("div");
        banner.id = "ota-banner";
        banner.className = "ota-banner";
        banner.setAttribute("role", "status");
        banner.innerHTML = `
            <div class="ota-banner-inner">
                <span class="ota-banner-icon" aria-hidden="true">
                    <svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                </span>
                <div class="ota-banner-text">
                    <strong>${t('ota_notice.title')}</strong>
                    <span>${t('ota_notice.body', { version: String(result.latest).replace(/[<>&"']/g, "") })}</span>
                </div>
                <button type="button" class="ota-banner-view">${t('ota_notice.view')}</button>
                <button type="button" class="ota-banner-close" aria-label="${t('ota_notice.dismiss')}" title="${t('ota_notice.dismiss')}">&times;</button>
            </div>`;

        const dismiss = () => {
            try { sessionStorage.setItem(OTA_NOTICE_DISMISSED_KEY, result.latest || "available"); } catch (e) { /* ignore */ }
            banner.classList.remove("show");
            setTimeout(() => banner.remove(), 300);
        };
        banner.querySelector(".ota-banner-view").addEventListener("click", () => {
            dismiss();
            showSection("firmware_update");
        });
        banner.querySelector(".ota-banner-close").addEventListener("click", dismiss);

        header.insertAdjacentElement("afterend", banner);
        requestAnimationFrame(() => requestAnimationFrame(() => banner.classList.add("show")));
    });
}

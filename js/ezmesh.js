function initEzmesh() {
	console.log("Initializing EZMesh...");

	const toggleController = document.getElementById("toggleController");
	const toggleAgent = document.getElementById("toggleAgent");
	const startBtn = document.getElementById("startBtn");
	const wpsBtn = document.getElementById("wpsBtn");

	if (!toggleController || !toggleAgent || !startBtn || !wpsBtn) {
		console.error("EZMesh elements not found");
		return false;
	}

	let selectedRole = null;
	let currentRole = null; // role read from UCI / SSID

	// --- Loading overlay helpers ---
	function showLoading(message = "Loading...") {
		const overlay = document.getElementById("loading-overlay");
		const loadingText = document.getElementById("loading-text");
		if (!overlay) return;
		if (loadingText) loadingText.textContent = message;
		overlay.classList.add("show");
	}

	function hideLoading() {
		const overlay = document.getElementById("loading-overlay");
		if (!overlay) return;
		overlay.classList.remove("show");
	}

	// --- Update Start Button & Toggles State ---
	// Header status pill + highlight of the selected mode tile
	function updateMeshStatus() {
		const pill = document.getElementById("ezmeshStatus");
		if (pill) {
			const running = currentRole === "controller" || currentRole === "agent";
			pill.textContent = running
				? t('ezmesh.status_running', { role: t('ezmesh.' + currentRole) })
				: t('ezmesh.status_stopped');
			pill.className = "mesh-status " + (running ? "running" : "stopped");
		}
		[toggleController, toggleAgent].forEach(cb => {
			const tile = cb.closest(".mesh-option");
			if (!tile) return;
			tile.classList.toggle("selected", cb.checked);
			tile.classList.toggle("locked", cb.disabled);
		});
	}

	function updateStartButton() {
		// Scenario A: EZMesh is already running
		if (currentRole === "controller" || currentRole === "agent") {
			startBtn.textContent = t('ezmesh.disable_ezmesh');
			startBtn.classList.add("active", "danger"); // 'danger' class can be styled as red/grey in CSS
			startBtn.dataset.enabled = "true";
			startBtn.dataset.action = "stop";
			startBtn.style.opacity = 1;

			// Lock out toggles from being changed while active
			toggleController.disabled = true;
			toggleAgent.disabled = true;
			updateMeshStatus();
			return;
		}

		// Scenario B: EZMesh is NOT running (Configuring mode)
		toggleController.disabled = false;
		toggleAgent.disabled = false;
		startBtn.textContent = t('ezmesh.start_ezmesh');
		startBtn.classList.remove("danger");
		startBtn.dataset.action = "start";

		if (selectedRole) {
			startBtn.classList.add("active");
			startBtn.dataset.enabled = "true";
			startBtn.style.opacity = 1;
		} else {
			startBtn.classList.remove("active");
			startBtn.dataset.enabled = "false";
			startBtn.style.opacity = 0.6;
		}
		updateMeshStatus();
	}

	// --- Initialize from UCI / SSID ---
	fetch('/cgi-bin/get_ezmesh_mode.sh')
		.then(r => r.json())
		.then(data => {
			currentRole = data.role; // "controller", "agent", "none"

			if (currentRole === "controller") {
				toggleController.checked = true;
				selectedRole = "controller";
				toggleAgent.checked = false;
			} else if (currentRole === "agent") {
				toggleAgent.checked = true;
				selectedRole = "agent";
				toggleController.checked = false;
			} else {
				// EZMesh not running
				toggleController.checked = false;
				toggleAgent.checked = false;
				selectedRole = null;
			}

			updateStartButton();
		})
		.catch(err => {
			console.warn("Failed to load EZMesh mode, defaulting toggles to off");
			currentRole = null;
			selectedRole = null;
			toggleController.checked = false;
			toggleAgent.checked = false;
			updateStartButton();
		});

	// --- Controller Toggle ---
	toggleController.addEventListener("change", () => {
		if (toggleController.checked) {
			// Only force reset if switching from agent → controller
			if (currentRole === "agent") {
				alert(t('ezmesh.factory_reset_controller'));
				toggleController.checked = false;
				return;
			}

			toggleAgent.checked = false;
			selectedRole = "controller";
		} else {
			selectedRole = null;
		}
		updateStartButton();
	});

	// --- Agent Toggle ---
	toggleAgent.addEventListener("change", () => {
		if (toggleAgent.checked) {
			// Only force reset if switching from controller → agent
			if (currentRole === "controller") {
				alert(t('ezmesh.factory_reset_agent'));
				toggleController.checked = false;
				return;
			}

			toggleController.checked = false;
			selectedRole = "agent";
		} else {
			selectedRole = null;
		}
		updateStartButton();
	});

	// --- Start / Disable EZMesh Handler ---
	startBtn.addEventListener("click", () => {
		if (startBtn.dataset.enabled !== "true") return;

		const currentAction = startBtn.dataset.action;

		// --- HANDLE DISABLE NETWORK ACTION ---
		if (currentAction === "stop") {
			const confirmDisable = confirm(t('ezmesh.confirm_disable'));
			if (!confirmDisable) return;

			showLoading(t('ezmesh.disabling'));

			// Disabling EZMesh is a full factory reset (same script as System > Factory Reset).
			// The router drops off the network mid-request, so a network error means "in progress".
			fetch('/cgi-bin/reset.sh', { method: 'POST' })
			.then(response => {
				if (!response.ok) throw new Error('HTTP ' + response.status);
				waitForDeviceAndReload();
			})
			.catch(err => {
				if (err instanceof TypeError) {
					waitForDeviceAndReload();
				} else {
					hideLoading();
					alert(t('ezmesh.disable_failed'));
				}
			});

			return; // Stop execution here for the disable workflow
		}

		// --- HANDLE EXISTING START ACTION ---
		const confirmation = confirm(t('ezmesh.confirm_start'));

		if (!confirmation) return;

		showLoading(t('ezmesh.starting_as', { role: selectedRole === 'controller' ? t('ezmesh.controller') : t('ezmesh.agent') }));

		fetch('/cgi-bin/ezmesh.sh', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: `role=${selectedRole}&action=start`
		})
		.then(response => {
			if (!response.ok) throw new Error("Failed to start EZMesh");

			setTimeout(() => {
				hideLoading();
				alert(t('ezmesh.start_complete'));
				// Elevate selected role to active running role
				currentRole = selectedRole;
				updateStartButton();
			}, 60000);
		})
		.catch(err => {
			hideLoading();
			alert(t('ezmesh.start_failed'));
		});
	});

	// --- WPS Button ---
	wpsBtn.addEventListener("click", () => {
		if (!selectedRole) {
			alert(t('ezmesh.select_role_first'));
			return;
		}

		const ok = confirm(t('ezmesh.confirm_wps'));
		if (!ok) return;

		showLoading(t('ezmesh.wps_starting'));

		fetch('/cgi-bin/wps.sh', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: `role=${selectedRole}`
		})
			.then(response => {
				if (!response.ok) throw new Error("WPS script failed");
				return response.json();
			})
			.then(data => {
				hideLoading();
				// wps.sh only says "success" when wpa_cli / hostapd_cli answered OK
				if (data && data.status === "success") {
					alert(t('ezmesh.wps_started'));
				} else {
					alert(t('ezmesh.wps_failed') + (data && data.message ? "\n\n" + data.message : ""));
				}
			})
			.catch(err => {
				hideLoading();
				alert(t('ezmesh.wps_failed'));
			});
	});

	console.log("EZMesh initialized - toggles reflect current role and force reset only on mode change");
	return true;
}
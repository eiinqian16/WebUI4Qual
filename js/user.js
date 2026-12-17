function showUserFeedback(message, type) {
    const banner = document.getElementById("user-feedback");
    if (!banner) return;
    banner.textContent = message;
    banner.className = `user-feedback-banner show ${type}`;
    banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function getCred() {
    const credCont = document.getElementById("cred-container");
    if (!credCont) return;

    const html = `
    <div class="user-card">
        <div class="user-header">
            <div class="user-header-icon">
                <svg width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                    <path d="M7 11V7a5 5 0 0110 0v4"></path>
                </svg>
            </div>
            <div>
                <h1>${t('user.change_password_title')}</h1>
                <p class="description">${t('user.manage_desc')}</p>
            </div>
        </div>
        <hr>

        <div id="user-feedback" class="user-feedback-banner"></div>

        <form id="cred" class="user-form" onsubmit="event.preventDefault(); changeCred();">
            <div class="form-group">
                <label for="oriPwd">${t('user.old_password_label')}</label>
                <input type="password" id="oriPwd" name="oriPwd" placeholder="${t('user.current_pwd_placeholder')}" required autocomplete="current-password">
            </div>

            <div class="form-group">
                <label for="newPwd">${t('user.new_password_label')}</label>
                <input type="password" id="newPwd" name="newPwd" placeholder="${t('user.new_pwd_placeholder')}" required autocomplete="new-password">
            </div>

            <div class="form-group">
                <label for="confirmPwd">${t('user.confirm_new_password_label')}</label>
                <input type="password" id="confirmPwd" name="confirmPwd" placeholder="${t('user.confirm_pwd_placeholder')}" required autocomplete="new-password">
            </div>

            <div class="form-checkbox-row">
                <label class="custom-checkbox-label" for="showPwdChk">
                    <input id="showPwdChk" type="checkbox" onchange="showPwd()">
                    <span>${t('user.show_password')}</span>
                </label>
            </div>

            <div class="form-actions">
                <button type="submit" id="save-cred-btn" class="btn-save">
                    <svg width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <path d="M5 13l4 4L19 7"></path>
                    </svg>
                    <span>${t('user.save_changes_button')}</span>
                </button>
            </div>
        </form>
    </div>
    `;
    credCont.innerHTML = html;
}

function changeCred() {
    const name = sessionStorage.getItem("loggedInUname") || "admin";
    const oPwd = document.getElementById("oriPwd") ? document.getElementById("oriPwd").value : "";
    const nPwd = document.getElementById("newPwd") ? document.getElementById("newPwd").value : "";
    const conPwd = document.getElementById("confirmPwd") ? document.getElementById("confirmPwd").value : "";

    const output = document.getElementById("output");
    if (output) output.innerText = "";

    if (!oPwd || !nPwd || !conPwd) {
        showUserFeedback(t('user.fill_all_fields'), "error");
        return false;
    }

    if (oPwd === nPwd) {
        showUserFeedback(t('user.same_password_error'), "error");
        return false;
    }

    if (nPwd !== conPwd) {
        showUserFeedback(t('user.password_mismatch'), "error");
        return false;
    }

    const body = "uname=" + encodeURIComponent(name) +
        "&oriPwd=" + encodeURIComponent(oPwd) +
        "&newPwd=" + encodeURIComponent(nPwd);

    const btn = document.getElementById("save-cred-btn");
    if (btn) btn.disabled = true;

    fetch("/cgi-bin/change_pwd.sh", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body
    })
        .then(response => response.text())
        .then(text => {
            try {
                const data = JSON.parse(text);

                if (data.status === "Success") {
                    showUserFeedback(t('user.password_changed_success'), "success");
                    const form = document.getElementById("cred");
                    if (form) form.reset();
                } else {
                    showUserFeedback(data.status || "Failed to change password", "error");
                }
            } catch (error) {
                console.error("JSON Parse Error:", error);
                showUserFeedback(t('user.invalid_json', { text: text }), "error");
            }
        })
        .catch(error => {
            console.error("Error:", error);
            showUserFeedback(t('login.request_failed', { error: error.message }), "error");
        })
        .finally(() => {
            if (btn) btn.disabled = false;
        });
}

function showPwd() {
    const passwordFields = document.querySelectorAll("#oriPwd, #newPwd, #confirmPwd");
    passwordFields.forEach(field => {
        field.type = field.type === "password" ? "text" : "password";
    });
}

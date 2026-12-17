function changeLanguage(lang) {
    let select = document.getElementById('langSelect');
    if (select) select.disabled = true;

    i18n.setLanguage(lang).then(() => {
        getLoginCred();
    }).finally(() => {
        // getLoginCred() rebuilds the form, so no need to re-enable the old select
    });
}

function getLoginCred() {
    const loginCont = document.getElementById("login");
    let html = `
    <form id="loginForm">
        <div class="container">
            <div class="login-header-row">
                <a href="https://www.airioncomm.com/" target="_blank">
                    <img src="/logo/logo.png" alt="Airion Web Console">
                </a>
                <div class="lang-switcher-login">
                    <select id="langSelect" aria-label="Language / Bahasa / 语言" onchange="changeLanguage(this.value)">
                        <option value="en">English</option>
                        <option value="ms">Bahasa Melayu</option>
                        <option value="zh">中文</option>
                    </select>
                </div>
            </div>

            <label class="auth-title" data-i18n="login.title">Authorization Required</label>
            <span class="auth-desc" data-i18n="login.description">Please enter your router credentials to continue.</span>

            <div id="loginAlert" class="login-alert"></div>

            <div class="form-field">
                <label for="uname">Username</label>
                <input type="text" placeholder="Enter Username" id="uname" name="uname" value="admin" required data-i18n-placeholder="login.username_placeholder">
            </div>

            <div class="form-field">
                <label for="pwd">Password</label>
                <input type="password" placeholder="Enter Password" id="pwd" name="pwd" data-i18n-placeholder="login.password_placeholder">
            </div>

            <button type="button" id="submitBtn" onclick="validateCred()" data-i18n="login.login_button">Sign In</button>
        </div>
    </form>
    `;
    loginCont.innerHTML = html;

    let select = document.getElementById("langSelect");
    if (select) select.value = i18n.currentLang;

    i18n.applyTranslations(loginCont);

    document.getElementById("loginForm").addEventListener("keypress", function (event) {
        if (event.key === "Enter") {
            event.preventDefault();
            validateCred();
        }
    });
}

function showAlert(message) {
    const alertBox = document.getElementById("loginAlert");
    if (alertBox) {
        alertBox.textContent = message;
        alertBox.classList.add("show");
    }
}

function hideAlert() {
    const alertBox = document.getElementById("loginAlert");
    if (alertBox) {
        alertBox.classList.remove("show");
    }
}

function validateCred() {
    let name = document.getElementById("uname").value.trim();
    let pwd = document.getElementById("pwd").value.trim();
    let loginBtn = document.getElementById("submitBtn");

    hideAlert();

    if (!name) {
        showAlert(t("login.username_required") || "Username is required");
        return;
    }

    loginBtn.innerHTML = `<span class="loader"></span> ${t("login.logging_in") || "Signing in..."}`;
    loginBtn.disabled = true;

    fetch("/cgi-bin/validate_login.sh", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `name=${encodeURIComponent(name)}&pwd=${encodeURIComponent(pwd)}`
    })
        .then(response => response.json())
        .then(data => {
            console.log("Login Response:", data);

            setTimeout(() => {
                if (data.status === "Success") {
                    sessionStorage.setItem("sessionID", data.session_id);
                    sessionStorage.setItem("loggedInUname", name);
                    console.log("Stored sessionID:", sessionStorage.getItem("sessionID"));
                    window.location.href = "index.html#overview";
                } else {
                    showAlert(data.status || "Invalid username or password");
                    loginBtn.innerHTML = t("login.login_button") || "Sign In";
                    loginBtn.disabled = false;
                }
            }, 600);
        })
        .catch(err => {
            console.error("Login fetch error:", err);
            showAlert("Unable to connect to router. Please try again.");
            loginBtn.innerHTML = t("login.login_button") || "Sign In";
            loginBtn.disabled = false;
        });
}

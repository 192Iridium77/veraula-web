(function () {
  const mounts = document.querySelectorAll("[data-account]");
  if (!mounts.length) return;

  const next = encodeURIComponent(location.pathname + location.search);

  function initial(name, email) {
    const source = (name || email || "V").trim();
    return source.charAt(0).toUpperCase();
  }

  function renderSignedOut(mount) {
    mount.replaceChildren();
    const link = document.createElement("a");
    link.className = "v-btn v-btn--secondary";
    link.href = "/auth/google?next=" + next;
    link.textContent = "Sign in";
    mount.appendChild(link);
  }

  function renderSignedIn(mount, user) {
    mount.replaceChildren();
    const pill = document.createElement("div");
    pill.className = "v-user-pill";
    const mark = document.createElement("span");
    mark.className = "v-user-pill__mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = initial(user.name, user.email);
    const name = document.createElement("span");
    name.className = "v-user-pill__name";
    name.textContent = user.name || user.email || "Account";
    pill.append(mark, name);

    const out = document.createElement("button");
    out.type = "button";
    out.className = "v-btn v-btn--secondary";
    out.textContent = "Sign out";
    out.addEventListener("click", async () => {
      out.disabled = true;
      try {
        await fetch("/auth/logout", { method: "POST" });
      } finally {
        location.reload();
      }
    });

    mount.append(pill, out);
  }

  async function refresh() {
    if (globalThis.VERAULA_STATIC_DEMO) {
      mounts.forEach((mount) => mount.replaceChildren());
      return;
    }
    let user = null;
    try {
      const response = await fetch("/api/me", { credentials: "same-origin" });
      if (response.status === 404) {
        mounts.forEach((mount) => mount.replaceChildren());
        return;
      }
      if (response.ok) {
        const body = await response.json().catch(() => ({}));
        user = body.user || null;
      }
    } catch {
      mounts.forEach((mount) => mount.replaceChildren());
      return;
    }
    mounts.forEach((mount) => {
      if (user) renderSignedIn(mount, user);
      else renderSignedOut(mount);
    });
  }

  refresh();
})();

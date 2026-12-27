const form = document.getElementById("scan-form");
const confirm = document.getElementById("scan-confirm");
const TO = "matt.martin0108@gmail.com";

if (form && confirm) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    const v = (name) => (form.elements[name] ? form.elements[name].value.trim() : "");
    const lines = [
      "Veraula scan request",
      "",
      "Name: " + v("name"),
      "Email: " + v("email"),
      "Phone: " + (v("phone") || "-"),
      "Property address: " + v("address"),
      "Preferred date: " + (v("preferred_date") || "-"),
      "Notes: " + (v("notes") || "-"),
    ];
    const href =
      "mailto:" + TO +
      "?subject=" + encodeURIComponent("Veraula scan request — " + v("address")) +
      "&body=" + encodeURIComponent(lines.join("\n"));

    form.hidden = true;
    confirm.hidden = false;
    confirm.focus();
    window.location.href = href;
  });
}

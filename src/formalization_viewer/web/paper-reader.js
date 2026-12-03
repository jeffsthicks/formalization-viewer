"use strict";

function preparePaperReader(container) {
  for (const passage of container.querySelectorAll(".article-written .linked-passage")) {
    const lean = passage.querySelector(":scope > .passage-link");
    if (lean) passage.addEventListener("click", event => {
      if (!event.target.closest("a, button, summary") && !window.getSelection()?.toString()) lean.click();
    });
  }
  for (const row of container.querySelectorAll(".article-row")) {
    const details = row.querySelectorAll(".article-written .article-label > details");
    const lean = row.querySelector(":scope > .article-lean");
    if (lean) {
      for (const source of details) {
        source.querySelector("summary").textContent = "Source TeX";
        lean.append(source);
      }
    }
  }
}

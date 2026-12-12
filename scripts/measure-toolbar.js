// Sweeps the note toolbar's width and reports any overflow; jsdom can't measure this.
// `pnpm mock`, open ?case=toolbar-wide (then toolbar-380-notranscribe) in each
// palette, and paste this into the console. Both sidebar gutters are swept.
(() => {
  const bar = document.querySelector("[data-tauri-drag-region]");
  if (!bar) throw new Error("no toolbar on this page — use ?case=toolbar-wide");
  const card = bar.parentElement;
  const restore = { cardWidth: card.style.width, padLeft: bar.style.paddingLeft };
  const report = [];

  for (const gutter of ["12px", "116px"]) {
    bar.style.paddingLeft = gutter;
    const overflows = [];
    let tightest = Infinity;
    let tightestAt = 0;
    // 220px is the row's content once every label has dropped.
    const from = parseInt(gutter, 10) + 12 + 220;
    for (let w = from; w <= 900; w += 1) {
      card.style.width = `${w}px`;
      void bar.offsetWidth; // force layout so the container query re-evaluates
      const over = bar.scrollWidth - bar.clientWidth;
      if (over > 0) overflows.push(`${w}px:+${over}`);
      const spacer = [...bar.children].find(
        (c) => c.tagName === "DIV" && !c.textContent.trim(),
      );
      const slack = spacer ? Math.round(spacer.getBoundingClientRect().width) : 0;
      if (slack < tightest) {
        tightest = slack;
        tightestAt = w;
      }
    }
    report.push({
      gutter,
      sweptFrom: `${from}px`,
      overflows: overflows.length,
      firstOverflows: overflows.slice(0, 5),
      tightestSlackPx: tightest,
      atWidth: `${tightestAt}px`,
    });
  }

  card.style.width = restore.cardWidth;
  bar.style.paddingLeft = restore.padLeft;
  const palette = document.documentElement.dataset.palette ?? "warm";
  console.table(report);
  if (report.some((r) => r.overflows > 0)) {
    console.error(`FAIL (${palette}): the toolbar overflows — retune the thresholds.`);
  } else {
    console.log(`OK (${palette}): no overflow at any swept width.`);
  }
  return report;
})();

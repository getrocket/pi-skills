#!/usr/bin/env node

import { connectBrowser, getActivePage } from "./browser-common.js";

const args = process.argv.slice(2);
const newTab = args.includes("--new");
const reload = args.includes("--reload");
const close = args.includes("--close");
const url = args.find((a) => !a.startsWith("--"));

if (close ? url || newTab || reload : !url) {
	console.log("Usage: browser-nav.js <url> [--new] [--reload]");
	console.log("       BROWSER_TARGET_ID=<tab-id> browser-nav.js --close");
	console.log("\nExamples:");
	console.log("  browser-nav.js https://example.com          # Navigate current tab");
	console.log("  browser-nav.js https://example.com --new    # Open in new tab and print its ID");
	console.log("  browser-nav.js https://example.com --reload # Navigate and force reload");
	console.log("  BROWSER_TARGET_ID=<tab-id> browser-nav.js --close # Close a tab you opened");
	process.exit(1);
}

// Without an explicit ID, getActivePage would fall back to the only open tab, which may be the user's.
if (close && !process.env.BROWSER_TARGET_ID) {
	console.error("--close needs BROWSER_TARGET_ID: the ID that --new printed for the tab you opened.");
	process.exit(1);
}

const b = await connectBrowser();

if (close) {
	const p = await getActivePage(b);
	const closedUrl = p.url();
	await p.close();
	console.log(`✓ Closed ${process.env.BROWSER_TARGET_ID}: ${closedUrl}`);
} else if (newTab) {
	const p = await b.newPage();
	await p.goto(url, { waitUntil: "domcontentloaded" });
	console.log(`✓ Opened ${p.target()._targetId}: ${url}`);
} else {
	const p = await getActivePage(b);
	await p.goto(url, { waitUntil: "domcontentloaded" });
	if (reload) {
		await p.reload({ waitUntil: "domcontentloaded" });
	}
	console.log("✓ Navigated to:", url);
}

await b.disconnect();

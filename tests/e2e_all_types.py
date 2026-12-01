import json, re, sys, time
from playwright.sync_api import sync_playwright, expect
BASE = "http://localhost:3100"; errors = []
def page(ctx, label):
    p = ctx.new_page(); p.set_viewport_size({"width": 390, "height": 844})
    p.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
    p.on("console", lambda m: m.type == "error" and errors.append(f"{label} console: {m.text}"))
    return p
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context()
    host = page(ctx, "host"); host.goto(BASE); host.wait_for_load_state("networkidle")
    host.fill("#name", "Host"); host.get_by_role("button", name="Create game").click()
    host.wait_for_url(re.compile(r"/g/[A-Z]{4}")); code = host.url.split("/g/")[1][:4]
    ps = []
    for n in ["Anna", "Bo", "Cleo"]:
        p = page(ctx, n); p.goto(f"{BASE}/g/{code}"); p.wait_for_load_state("networkidle")
        p.fill("#name", n); p.get_by_role("button", name="Join game").click(); ps.append(p)
    expect(host.get_by_text("Players (4)")).to_be_visible(timeout=15000)
    host.locator("details.settings > summary").click()
    host.get_by_role("radio", name="Blitz").click()
    host.get_by_role("radio", name="Spicy").click()
    host.get_by_role("switch", name=re.compile("^Room stats")).click()
    host.get_by_role("switch", name=re.compile("^Who said it")).click()
    host.get_by_role("button", name="Start game").click()
    seen = set()
    everyone = [host] + ps
    for rnd in range(1, 9):
        loc = ps[0].get_by_text(re.compile(rf"^Round {rnd} · "))
        expect(loc).to_be_visible(timeout=40000)
        kind = loc.inner_text().split("· ")[1]; seen.add(kind)
        for i, p in enumerate(everyone):
            if kind == "Estimate":
                p.get_by_placeholder("First instinct…").fill(str(10 ** i))
                p.get_by_role("button", name="Lock in").click()
            elif kind == "Hot take":
                p.get_by_role("button", name="Agree 👍" if i % 3 else "Disagree 👎").click()
            else:
                p.locator(".grid2 button").nth((i + 1) % 4).click()
        expect(host.get_by_text(re.compile(r"^(You: \+\d+ sips?|You're safe)"))).to_be_visible(timeout=10000)
        # a giver (estimate) picks someone quickly so it keeps moving
        for p in everyone:
            card = p.locator(".accent-card")
            if card.count():
                card.locator("button").first.click()
        print("round", rnd, kind)
        if rnd == 4:
            # debt collector may interrupt: pay if it's on you
            pass
        # pay off any debt collector that shows up before the next round
        t0 = time.time()
        while time.time() - t0 < 25:
            if ps[0].get_by_text(re.compile(rf"^Round {rnd+1} · ")).count(): break
            for p in everyone:
                btn = p.get_by_role("button", name=re.compile(r"^I drank \d+$"))
                if btn.count(): btn.click(); print("  debt paid")
            time.sleep(0.5)
    print("types seen:", seen)
    # host leaves -> take over
    host.close()
    expect(ps[0].get_by_role("button", name="Take over as host")).to_be_visible(timeout=45000)
    ps[0].get_by_role("button", name="Take over as host").click()
    expect(ps[0].locator(".pill", has_text="host")).to_be_visible(timeout=10000)
    print("takeover ok")
    b.close()
print("ERRORS:", errors if errors else "none")

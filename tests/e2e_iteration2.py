import json, re, sys, time
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"
errors = []
shots = "/home/claude/e2e/shots"
import os; os.makedirs(shots, exist_ok=True)

def page(ctx, label):
    p = ctx.new_page()
    p.set_viewport_size({"width": 390, "height": 844})
    p.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
    p.on("console", lambda m: m.type == "error" and "favicon" not in m.text and errors.append(f"{label} console: {m.text}"))
    return p

def host_state(host, code):
    raw = host.evaluate(f"sessionStorage.getItem('sipsy:state:{code}')")
    return json.loads(raw)["s"]

def answer_estimate(p, v):
    p.get_by_placeholder("First instinct…").fill(str(v))
    p.get_by_role("button", name="Lock in").click()

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context()
    host = page(ctx, "host")
    host.goto(BASE + "/"); host.wait_for_load_state("networkidle")
    host.fill("#name", "Host")
    host.get_by_role("button", name="Create game").click()
    host.wait_for_url(re.compile(r"/g/[A-Z]{4}"))
    code = host.url.split("/g/")[1][:4]
    anna = page(ctx, "anna"); bo = page(ctx, "bo")
    for p, n in [(anna, "Anna"), (bo, "Bo")]:
        p.goto(f"{BASE}/g/{code}"); p.wait_for_load_state("networkidle")
        p.fill("#name", n); p.get_by_role("button", name="Join game").click()
    expect(host.get_by_text("Players (3)")).to_be_visible(timeout=15000)
    expect(bo.get_by_text("Waiting for Host to start…")).to_be_visible(timeout=10000)
    print("lobby ok")

    # Settings: Unhinged, Fast, estimate only, sound = beat on host
    host.locator("details.settings > summary").click()
    host.get_by_role("radio", name="Unhinged").click()
    host.get_by_role("switch", name=re.compile("^Most likely to")).click()
    host.get_by_role("switch", name=re.compile("^Hot take")).click()
    host.get_by_role("switch", name=re.compile("^Room stats")).click()
    host.get_by_role("switch", name=re.compile("^Who said it")).click()
    host.get_by_role("radio", name="Beat").click()
    expect(bo.get_by_text(re.compile(r"Unhinged · Fast · Estimate$"))).to_be_visible(timeout=10000)
    host.screenshot(path=f"{shots}/1-lobby-host.png", full_page=True)
    print("settings ok")

    host.get_by_role("button", name="Start game").click()
    expect(anna.get_by_text("Round 1 · Estimate")).to_be_visible(timeout=10000)
    ans = host_state(host, code)["round"]["answer"]
    answer_estimate(host, ans + 1); time.sleep(0.2)
    answer_estimate(anna, 999999999); time.sleep(0.2)
    anna.screenshot(path=f"{shots}/2-question-anna.png")
    answer_estimate(bo, ans)
    expect(anna.get_by_text(re.compile(r"^You: \+3 sips"))).to_be_visible(timeout=10000)
    expect(bo.get_by_text(re.compile(r"^Give 4 sips to"))).to_be_visible()
    expect(bo.get_by_text(re.compile(r"locked in last|Slowpoke|Slow as fuck"))).to_be_visible()
    bo.screenshot(path=f"{shots}/3-reveal-bo.png", full_page=True)
    bo.locator(".accent-card button", has_text="Anna").click()
    expect(anna.get_by_text("😈 Bo gave you 4 sips")).to_be_visible(timeout=5000)
    print("round 1 ok: loser, slowpoke, give, toast")

    # auto next after the give (2.5 s)
    expect(anna.get_by_text("Round 2 · Estimate")).to_be_visible(timeout=10000)
    print("auto next ok")
    ans = host_state(host, code)["round"]["answer"]
    answer_estimate(host, ans + 2); answer_estimate(anna, -999999); answer_estimate(bo, ans)
    expect(bo.get_by_text(re.compile(r"^Give 4 sips to"))).to_be_visible(timeout=10000)
    # Bo doesn't pick: the game picks after the reveal time
    expect(host.get_by_text(re.compile(r"Bo took too long. The game picked"))).to_be_visible(timeout=20000)
    print("auto give ok")

    # Anna now owes 7 + 3 (+ maybe 4) >= 8: Debt Collector on the next step
    expect(anna.get_by_text("🚨 Debt Collector 🚨")).to_be_visible(timeout=15000)
    expect(host.get_by_text(re.compile(r"^Anna owes \d+ sips\.$"))).to_be_visible()
    anna.screenshot(path=f"{shots}/4-debt-anna.png", full_page=True)
    host.screenshot(path=f"{shots}/5-debt-host.png", full_page=True)
    owed_before = host_state(host, code)["event"]["owed"]
    anna.get_by_role("button", name=re.compile(r"^I drank \d+$")).click()
    expect(host.get_by_text("Anna paid up.")).to_be_visible(timeout=5000)
    st = host_state(host, code)
    a = [p for p in st["players"] if p["name"] == "Anna"][0]
    assert a["drunk"] == (owed_before + 1) // 2, (a, owed_before)
    print("debt collector ok", owed_before, "->", a["bank"])
    expect(anna.get_by_text("Round 3 · Estimate")).to_be_visible(timeout=10000)
    expect(anna.get_by_text(re.compile(r"\+1 interest in \d:\d\d"))).to_be_visible()
    print("interest countdown visible")

    # Timer runs out with nobody answering -> silent +1s, then Hold (pause) from the reveal
    expect(host.get_by_text(re.compile(r"didn’t even answer"))).to_be_visible(timeout=20000)
    host.get_by_role("button", name="Hold").click()
    expect(bo.get_by_text("Paused ⏸")).to_be_visible(timeout=5000)
    host.get_by_role("button", name="Resume").click()
    expect(bo.get_by_text("Paused ⏸")).to_have_count(0, timeout=5000)
    print("hold/resume ok")

    # Reload mid-game keeps everything
    bo.reload()
    expect(bo.get_by_text("Your tab")).to_be_visible(timeout=15000)
    print("reload ok")

    host.get_by_role("button", name="Menu").click()
    host.once("dialog", lambda d: d.accept())
    host.get_by_role("button", name="End game").click()
    expect(anna.get_by_text("Game over 🏁")).to_be_visible(timeout=10000)
    anna.screenshot(path=f"{shots}/6-ended-anna.png", full_page=True)
    print("end ok")
    b.close()

print("ERRORS:", errors if errors else "none")

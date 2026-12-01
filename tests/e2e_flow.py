import re, sys, time
from playwright.sync_api import sync_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"
Q = "?tab" if "localhost" not in BASE else ""
errors = []

def page(ctx, label):
    p = ctx.new_page()
    p.set_viewport_size({"width": 390, "height": 800})
    p.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
    p.on("console", lambda m: m.type == "error" and errors.append(f"{label} console: {m.text}"))
    return p

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context()
    host = page(ctx, "host")
    host.goto(BASE + "/" + Q)
    host.wait_for_load_state("networkidle")
    host.fill("#name", "Host")
    host.get_by_role("button", name="Create game").click()
    host.wait_for_url(re.compile(r"/g/[A-Z]{4}"))
    code = host.url.split("/g/")[1][:4]
    print("code", code)
    expect(host.get_by_text("Players (1)")).to_be_visible()

    players = []
    for name in ["Anna", "Bo"]:
        p = page(ctx, name)
        p.goto(f"{BASE}/g/{code}{Q}")
        p.wait_for_load_state("networkidle")
        p.fill("#name", name)
        p.get_by_role("button", name="Join game").click()
        players.append(p)
    expect(host.get_by_text("Players (3)")).to_be_visible(timeout=15000)
    for p in players:
        expect(p.get_by_text("Players (3)")).to_be_visible(timeout=15000)
    print("lobby ok")

    # Estimate only first
    host.get_by_role("button", name="✓ Most likely to").click()
    host.get_by_role("button", name="✓ Hot take").click()
    host.get_by_role("button", name="15s").click()
    host.get_by_role("button", name="Start game").click()
    for p in [host] + players:
        expect(p.get_by_text("Round 1 · Estimate")).to_be_visible(timeout=10000)
    prompt = host.locator(".prompt").inner_text()
    print("Q1:", prompt)
    for p, v in zip([host] + players, ["1", "999999999", "2"]):
        p.get_by_placeholder("Your guess").fill(v)
        p.get_by_role("button", name="Lock in").click()
    for p in [host] + players:
        expect(p.get_by_text(re.compile(r"^Answer:"))).to_be_visible(timeout=10000)
    print("reveal ok")
    expect(players[0].get_by_text("You: +3 sips 🍺")).to_be_visible()
    # Anna owes 3 -> drink 1
    players[0].get_by_role("button", name="Drink", exact=True).click()
    players[0].get_by_role("button", name="I drank 1").click()
    expect(host.get_by_role("button", name="Scores")).to_be_visible()
    host.get_by_role("button", name="Scores").click()
    sheet = host.locator(".sheet")
    expect(sheet.get_by_text("1 drunk · 2 owed")).to_be_visible(timeout=10000)
    host.get_by_role("button", name="Close").click()
    print("sip account ok")

    # giver: closest of host(1)/Bo(2) depends on answer; whoever is giver gives to Anna
    for p in [host] + players:
        if p.get_by_text(re.compile(r"^Give \d sips to")).count():
            p.locator(".card.stack button", has_text="Anna").click()
            print("giver gave")
    time.sleep(1)

    # Round 2: switch types via restart? just enable all types: need lobby -> use next round with current settings
    host.get_by_role("button", name="Next round").click()
    for p in [host] + players:
        expect(p.get_by_text("Round 2 · Estimate")).to_be_visible(timeout=10000)
    # nobody answers -> timer (15s) closes; everyone silent
    expect(host.get_by_text(re.compile(r"No answer from"))).to_be_visible(timeout=25000)
    print("timer close ok")

    # Refresh resilience: player reloads mid-game and keeps account
    players[1].reload()
    expect(players[1].get_by_text("Round 2 · Estimate")).to_be_visible(timeout=15000)
    print("player reload ok")
    host.reload()
    expect(host.get_by_role("button", name="Next round")).to_be_visible(timeout=15000)
    print("host reload ok")

    host.get_by_role("button", name="Pause").click()
    expect(players[0].get_by_text("Paused ⏸")).to_be_visible(timeout=10000)
    host.get_by_role("button", name="Resume").click()
    expect(players[0].get_by_text("Paused ⏸")).to_have_count(0, timeout=10000)
    print("pause ok")

    host.once("dialog", lambda d: d.accept())
    host.get_by_role("button", name="End game").click()
    for p in [host] + players:
        expect(p.get_by_text("Game over 🏁")).to_be_visible(timeout=10000)
    host.get_by_role("button", name="Play again").click()
    expect(players[0].get_by_text("Players (3)")).to_be_visible(timeout=10000)
    print("end/restart ok")

    # Most likely to + hot take
    host.get_by_role("button", name="Most likely to").click()
    expect(host.get_by_role("button", name="✓ Most likely to")).to_be_visible()
    host.get_by_role("button", name="✓ Estimate").click()
    expect(host.get_by_role("button", name="Estimate", exact=True)).to_be_visible()
    host.get_by_role("button", name="Start game").click()
    expect(host.get_by_text("Round 1 · Most likely to")).to_be_visible(timeout=10000)
    for p in [host] + players:
        p.locator(".card .stack button", has_text="Bo").first.click()
    expect(players[1].get_by_text("You: +3 sips 🍺")).to_be_visible(timeout=10000)
    print("most likely ok")

    host.get_by_role("button", name="Pause").click()
    # change types while paused isn't possible from lobby; continue
    host.get_by_role("button", name="Resume").click()

    # Host leaves -> takeover
    host.close()
    expect(players[0].get_by_role("button", name="Take over as host")).to_be_visible(timeout=40000)
    players[0].get_by_role("button", name="Take over as host").click()
    expect(players[0].get_by_role("button", name="Next round")).to_be_visible(timeout=10000)
    players[0].get_by_role("button", name="Next round").click()
    expect(players[1].get_by_text("Round 2 · Most likely to")).to_be_visible(timeout=10000)
    print("takeover ok")

    players[0].screenshot(path="/home/claude/e2e/anna.png", full_page=True)
    b.close()

print("ERRORS:", errors if errors else "none")

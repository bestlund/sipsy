import json, re, time
from playwright.sync_api import sync_playwright, expect
BASE = "http://localhost:3100"; errors = []; shots = "/home/claude/e2e/shots"
def page(ctx, label):
    p = ctx.new_page(); p.set_viewport_size({"width": 390, "height": 844})
    p.on("pageerror", lambda e: errors.append(f"{label}: {e}"))
    p.on("console", lambda m: m.type == "error" and errors.append(f"{label} console: {m.text}"))
    return p
def hs(host, code): return json.loads(host.evaluate(f"sessionStorage.getItem('sipsy:state:{code}')"))["s"]
def only(host, kind, labels):
    # open settings, turn on `kind`, turn off the rest
    sw = host.get_by_role("switch", name=re.compile("^" + kind))
    if sw.get_attribute("aria-checked") != "true": sw.click()
    for other in labels:
        if other == kind: continue
        o = host.get_by_role("switch", name=re.compile("^" + other))
        if o.get_attribute("aria-checked") == "true": o.click()
    expect(host.get_by_role("switch", name=re.compile("^" + kind))).to_have_attribute("aria-checked", "true")
LABELS = ["Estimate", "Most likely to", "Hot take", "Room stats", "Who said it", "Imposter"]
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
    everyone = [host] + ps
    names = ["Host", "Anna", "Bo", "Cleo"]
    expect(host.get_by_text("Players (4)")).to_be_visible(timeout=15000)
    host.locator("details.settings > summary").click()
    only(host, "Imposter", LABELS)
    host.get_by_role("button", name="Start game").click()

    # --- Imposter ---
    expect(ps[0].get_by_text(re.compile(r"Imposter · Your role"))).to_be_visible(timeout=10000)
    st = hs(host, code); imps = [next(p["name"] for p in st["players"] if p["id"] == i) for i in st["round"]["imposters"]]
    print("imposters:", imps, "word:", st["round"]["word"])
    for p, n in zip(everyone, names):
        expect(p.get_by_text("Tap to see your role")).to_be_visible()
        p.locator(".rolecard").click()
        if n in imps: expect(p.get_by_text("You’re an imposter 🕵️")).to_be_visible()
        else: expect(p.locator(".role-word")).to_have_text(st["round"]["word"])
    ps[0].screenshot(path=f"{shots}/p2-role.png")
    for p in everyone: p.get_by_role("button", name="Got it").click()
    expect(ps[1].get_by_text("Go around the room: everyone says ONE word about it.")).to_be_visible(timeout=5000)
    ps[1].screenshot(path=f"{shots}/p2-talk.png")
    host.get_by_role("button", name="Start the vote").click()
    expect(ps[2].get_by_text("Who’s an imposter?")).to_be_visible(timeout=5000)
    ps[2].screenshot(path=f"{shots}/p2-vote.png")
    for i, p in enumerate(everyone):
        if i == 3: p.get_by_role("button", name="No imposter 🤷").click()
        else: p.locator(".grid2 button").first.click()
    expect(host.get_by_text(re.compile(r"^(Imposters?: .*|There was no imposter 😈|Everyone was an imposter 🤡)$"))).to_be_visible(timeout=8000)
    host.screenshot(path=f"{shots}/p2-imposter-reveal.png", full_page=True)
    print("imposter ok")

    # back to lobby to switch modes: end + play again
    def to_lobby():
        host.get_by_role("button", name="Menu").click()
        host.once("dialog", lambda d: d.accept())
        host.get_by_role("button", name="End game").click()
        expect(host.get_by_text("Game over 🏁")).to_be_visible(timeout=8000)
        host.get_by_role("button", name="Play again").click()
        expect(host.get_by_role("button", name="Start game")).to_be_visible(timeout=8000)
        host.locator("details.settings > summary").click()

    # --- Room stats ---
    to_lobby(); only(host, "Room stats", LABELS)
    host.get_by_role("button", name="Start game").click()
    expect(ps[0].get_by_text(re.compile(r"Room stats · Secret answer"))).to_be_visible(timeout=10000)
    ps[0].screenshot(path=f"{shots}/p2-secret.png")
    for i, p in enumerate(everyone):
        p.get_by_placeholder("Your number").fill(str(i * 2 + 1)); p.get_by_role("button", name="Lock in").click()
    expect(ps[1].get_by_text("Guess the room’s total")).to_be_visible(timeout=8000)
    for i, p in enumerate(everyone):
        p.get_by_placeholder("Room total…").fill(str(16 + i * 5))
        if i == 0: p.get_by_role("switch", name=re.compile("^Double down")).click()
        p.get_by_role("button", name="Lock in").click()
    expect(host.get_by_text("Room total: 16. Highest single answer: 7. 👀")).to_be_visible(timeout=8000)
    expect(host.get_by_text("Answers, no names: 1, 3, 5, 7")).to_be_visible()
    expect(host.get_by_text(re.compile(r"Host nailed it EXACTLY and hands out 8 sips"))).to_be_visible()
    host.screenshot(path=f"{shots}/p2-roomstats-reveal.png", full_page=True)
    print("room stats ok")

    # --- Who said it ---
    to_lobby(); only(host, "Who said it", LABELS)
    host.get_by_role("button", name="Start game").click()
    expect(ps[0].get_by_text(re.compile(r"Who said it · Write"))).to_be_visible(timeout=10000)
    for n, p in zip(names, everyone):
        p.get_by_placeholder("Your answer…").fill(f"{n} did something <b>stupid</b>")
        p.get_by_role("button", name="Send anonymously").click()
    expect(ps[0].get_by_text("Who wrote this?")).to_be_visible(timeout=8000)
    author = next(p["name"] for p in hs(host, code)["players"] if p["id"] == hs(host, code)["round"]["author"])
    print("author:", author)
    for n, p in zip(names, everyone):
        if n == author:
            expect(p.get_by_text("That one’s yours 🤫 Keep a straight face.")).to_be_visible()
            p.screenshot(path=f"{shots}/p2-whosaid-author.png")
        else:
            p.locator(".grid2 button", has_text=author).click() if n != "Anna" else p.locator(".grid2 button").first.click()
    expect(host.get_by_text(f"Written by {author}")).to_be_visible(timeout=8000)
    expect(host.locator(".quote")).to_contain_text("<b>stupid</b>")  # rendered as text, not HTML
    host.screenshot(path=f"{shots}/p2-whosaid-reveal.png", full_page=True)
    print("who said it ok")
    b.close()
print("ERRORS:", errors if errors else "none")

import os, re, sys, time, traceback, getpass
from pathlib import Path
from decimal import Decimal
from urllib.parse import urljoin, urlparse
from playwright.sync_api import sync_playwright, expect

BASE = "https://kingsreach.jqnorman.com"
STAT = os.getenv("VISION_STAT", "Vitality").strip()
CHARACTER = "Apex"
DRY = os.getenv("VISION_DRY_RUN", "true").lower() != "false"
ALLOWED = {"Strength", "Dexterity", "Intelligence", "Vitality", "Wisdom"}
MAX_MEAL_PRICE = 100
MAX_MEALS_PER_RUN = 10

def unique_visible(locator):
    matches = [x for x in locator.all() if x.is_visible()]
    if len(matches) != 1:
        raise RuntimeError("Expected exactly one visible match; found " + str(len(matches)))
    return matches[0]

def resource(page, name):
    # Read actual visible DOM labels; do not depend on the accessibility name.
    pattern = re.compile(r"^" + re.escape(name) + r"\s*:?\s*([\d,]+)\s*/\s*([\d,]+)$", re.I)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if urlparse(page.url).scheme != "https" or urlparse(page.url).netloc != urlparse(BASE).netloc:
            raise RuntimeError("Unexpected origin during resource check")
        labels = page.locator('button, [role="button"], [aria-label], [title], [role="progressbar"]').evaluate_all("""els => els.filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.innerText || '', e.textContent || ''])""")
        matches = set()
        for pair in labels:
            for label in pair:
                m = pattern.fullmatch(" ".join((label or "").split()))
                if m:
                    matches.add(tuple(int(x.replace(",", "")) for x in m.groups()))
        if not matches:
            body_text = " ".join(page.locator("body").inner_text().split())
            fallback = re.compile(r"\b" + re.escape(name) + r"\s*:?\s*([\d,]+)\s*/\s*([\d,]+)\b", re.I)
            matches.update(tuple(int(x.replace(",", "")) for x in m.groups()) for m in fallback.finditer(body_text))
        if not matches and name == "Energy" and page.url.rstrip("/") == BASE + "/training":
            # Responsive layout can hide the number in the desktop header.
            # Only use a complete, unambiguous rendered resource label.
            page.set_viewport_size({"width": 760, "height": 950})
            page.wait_for_timeout(250)
            body_text = " ".join(page.locator("body").inner_text().split())
            matches.update(tuple(int(x.replace(",", "")) for x in m.groups()) for m in fallback.finditer(body_text))
        if len(matches) == 1:
            current, maximum = next(iter(matches))
            if maximum > 0 and 0 <= current <= maximum:
                return current, maximum
        if len(matches) > 1:
            raise RuntimeError("Conflicting " + name + " resource readings")
        page.wait_for_timeout(350)
    body_text = " ".join(page.locator("body").inner_text().split())
    # Print only numeric resource fragments, never page contents or credentials.
    fragments = re.findall(r"\b(?:Energy|Morale|Vigor|Health|Mana)\s*:?\s*[\d,]+(?:\s*/\s*[\d,]+)?", body_text, re.I)
    print("Visible resource fragments:", ", ".join(dict.fromkeys(fragments)) or "none", flush=True)
    print("Resource labels detected in rendered controls:", len(labels), flush=True)
    # Diagnostic only: numeric energy text, never raw HTML or full page text.
    nearby = []
    for pair in labels:
        for label in pair:
            normalized = " ".join((label or "").split())
            for match in re.finditer(r"(?i)\b(?:energy|stamina)\b[\s:·()/+\-0-9,]{0,40}", normalized):
                fragment = match.group(0).strip()
                if fragment not in nearby:
                    nearby.append(fragment)
    print("Energy label fragments:", " | ".join(nearby[:15]) or "none", flush=True)
    raise RuntimeError("Could not read visible " + name + " resource bar")

def refill_morale(page, budget):
    current, maximum = resource(page, "Morale")
    print("Morale:", current, "/", maximum)
    if current >= maximum:
        return
    link = unique_visible(page.get_by_role("link", name=re.compile(r"^Valinor(?:\s+Wages)?$", re.I)))
    url = urljoin(BASE, link.get_attribute("href") or "")
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != urlparse(BASE).netloc or not parsed.path.startswith("/kingdom/"):
        raise RuntimeError("Valinor destination not verified")
    page.goto(url, wait_until="domcontentloaded")
    page.get_by_text("You live here", exact=True).wait_for(state="visible")
    pattern = re.compile(r"^Meal\s*·\s*([\d,]+)$", re.I)
    while True:
        current, maximum = resource(page, "Morale")
        if current >= maximum:
            print("Morale full:", current)
            return
        button = unique_visible(page.get_by_role("button", name=pattern))
        m = pattern.fullmatch(button.inner_text().strip())
        if not m or not 0 < int(m.group(1).replace(",", "")) <= MAX_MEAL_PRICE:
            raise RuntimeError("Meal price not verified or above limit")
        price = int(m.group(1).replace(",", ""))
        if not button.is_enabled():
            raise RuntimeError("Meal unavailable")
        if DRY:
            print("Dry run: verified meal option, price:", price)
            return
        if budget["meals"] >= MAX_MEALS_PER_RUN:
            raise RuntimeError("Meal limit reached")
        button.click()
        budget["meals"] += 1
        budget["gold"] += price
        # A slow UI update is not a reason to submit another purchase.
        deadline = time.monotonic() + 12
        after = current
        while time.monotonic() < deadline:
            page.wait_for_timeout(750)
            after, _ = resource(page, "Morale")
            if after > current:
                break
        if after <= current:
            raise RuntimeError("Morale increase not verified; no retry")
        print("Meal:", price, "gold | morale:", current, "->", after)

def identity_visible(page):
    if urlparse(page.url).scheme != "https" or urlparse(page.url).netloc != urlparse(BASE).netloc:
        return False
    if page.locator('input[type="password"]:visible').count():
        return False
    candidates = page.get_by_text(re.compile(r"^" + re.escape(CHARACTER) + r"$", re.I))
    return any(e.is_visible() for e in candidates.all())

def verify_identity(page, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if identity_visible(page):
            return
        page.wait_for_timeout(400)
    login_visible = bool(page.locator('input[type="password"]:visible').count())
    print("Login form still visible:", login_visible, flush=True)
    print("On expected game origin:", urlparse(page.url).netloc == urlparse(BASE).netloc, flush=True)
    if login_visible:
        body = page.locator("body").inner_text()
        if re.search(r"invalid credentials|incorrect password|invalid username|invalid password|incorrect username|login failed", body, re.I):
            print("Game reports a login error", flush=True)
        raise RuntimeError("Login not accepted or still pending; check credentials in your normal browser")
    raise RuntimeError("Login form gone but Apex identity not confirmed; no game actions taken")

def displayed_stat(card, stat):
    # Only accept the known rendered card format: stat, multiplier, base, gear.
    # An unfamiliar layout must not interrupt training or invent a reading.
    pattern = re.compile(
        r"^\s*" + re.escape(stat) +
        r"\s*[×x]\s*\d+(?:\.\d+)?\s*([\d,]+(?:\.\d+)?)"
        r"\s*\(\s*[\d,]+(?:\.\d+)?\s+with gear\s*\)", re.I
    )
    try:
        match = pattern.search(" ".join(card.inner_text(timeout=2500).split()))
        if match:
            return Decimal(match.group(1).replace(",", ""))
    except Exception:
        pass
    return None

def main():
    if STAT not in ALLOWED:
        raise RuntimeError("Unrecognised training stat")
    with sync_playwright() as p:
        executable = os.getenv("VISION_CHROMIUM_PATH")
        options = {"headless": True}
        if executable:
            options.update(executable_path=executable, args=["--no-sandbox", "--disable-dev-shm-usage"])
        browser = p.chromium.launch(**options)
        local = bool(executable)
        state = Path.home() / ".vision-private" / "session.json" if local else None
        if state is not None:
            os.umask(0o077)
            state.parent.mkdir(mode=0o700, exist_ok=True)
            state.parent.chmod(0o700)
        context_options = {"viewport": {"width": 1280, "height": 800}} if local else {}
        if state is not None and state.is_file():
            state.chmod(0o600)
            context_options["storage_state"] = str(state)
            print("Loading saved local session", flush=True)
        context = browser.new_context(**context_options)
        page = context.new_page()
        page.set_default_timeout(15000)
        print("Opening Kingsreach", flush=True)
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_timeout(1500)
        if state is not None and state.is_file():
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline and not identity_visible(page) and not page.locator('input[type="password"]:visible').count():
                page.wait_for_timeout(400)
        already_signed_in = identity_visible(page)
        if already_signed_in:
            print("Existing session recognised", flush=True)
        else:
            passwords = page.locator('input[type="password"]:visible')
            if passwords.count() == 0:
                links = page.get_by_role("link", name=re.compile(r"^(log\s*in|sign\s*in)$", re.I))
                if links.count():
                    unique_visible(links).click()
            passwords.first.wait_for(state="visible")
            if urlparse(page.url).scheme != "https" or urlparse(page.url).netloc != urlparse(BASE).netloc:
                raise RuntimeError("Unexpected login origin; credentials not entered")
            password = unique_visible(passwords)
            forms = password.locator("xpath=ancestor::form[1]")
            scope = forms.first if forms.count() else page
            print("Password field identified", flush=True)
            fields = scope.locator('input:visible:not([disabled]):not([readonly])')
            candidates = []
            preferred = []
            for field in fields.all():
                kind = (field.get_attribute("type") or "text").lower()
                if kind not in ("text", "email", "tel"):
                    continue
                hints = " ".join(field.get_attribute(a) or "" for a in ("name", "id", "autocomplete", "placeholder", "aria-label"))
                candidates.append(field)
                if re.search(r"user|email|login|account|character", hints, re.I):
                    preferred.append(field)
            choices = preferred or candidates
            print("Login field candidates:", len(choices), flush=True)
            if len(choices) != 1:
                raise RuntimeError("Could not uniquely identify the login field; no credentials entered")
            submits = [b for b in scope.locator('button[type="submit"], input[type="submit"], button:not([type])').all() if b.is_visible() and b.is_enabled()] if forms.count() else []
            named = [b for b in scope.get_by_role("button", name=re.compile(r"^(log\s*in|sign\s*in|enter kingsreach|enter game|continue)$", re.I)).all() if b.is_visible() and b.is_enabled()]
            buttons = named or submits
            print("Login submit candidates:", len(buttons), flush=True)
            if len(buttons) != 1:
                raise RuntimeError("Could not uniquely identify the login button; no credentials entered")
            if forms.count():
                action = urljoin(page.url, scope.get_attribute("action") or page.url)
                if urlparse(action).scheme != "https" or urlparse(action).netloc != urlparse(BASE).netloc:
                    raise RuntimeError("Unexpected login form destination; credentials not entered")
            username = os.getenv("KING_USERNAME")
            secret = os.getenv("KING_PASSWORD")
            if local and sys.stdin.isatty():
                if not username:
                    username = input("Kingsreach login: ")
                if not secret:
                    secret = getpass.getpass("Password: ")
            if not username or not secret:
                raise RuntimeError("Login required; start an interactive dry run or supply credentials securely")
            choices[0].fill(username)
            password.fill(secret)
            del secret
            print("Submitting login", flush=True)
            buttons[0].click()
            verify_identity(page)
        if urlparse(page.url).scheme != "https" or urlparse(page.url).netloc != urlparse(BASE).netloc:
            raise RuntimeError("Unexpected authenticated origin")
        verify_identity(page, timeout=10)
        if state is not None:
            temporary = state.with_suffix(".tmp")
            context.storage_state(path=str(temporary))
            temporary.chmod(0o600)
            temporary.replace(state)
            print("Session saved privately on this phone", flush=True)
        print("Character verified: Apex")
        print("Reading character resource bars", flush=True)
        current_morale, max_morale = resource(page, "Morale")
        print(f"Morale: {current_morale}/{max_morale}", flush=True)
        budget = {"meals": 0, "gold": 0}
        def open_training():
            print("Opening training page", flush=True)
            path = os.getenv("VISION_TRAIN_PATH", "/training").strip()
            if path:
                if not path.startswith("/") or path.startswith("//"):
                    raise RuntimeError("Training path must be a same-site relative path")
                page.goto(BASE + path, wait_until="domcontentloaded")
            else:
                nav = page.get_by_role("link", name=re.compile(r"^(training|train|gym|training grounds)$", re.I))
                if not any(x.is_visible() for x in nav.all()):
                    menu = page.get_by_role("button", name=re.compile(r"menu|navigation", re.I))
                    if any(x.is_visible() for x in menu.all()):
                        unique_visible(menu).click()
                unique_visible(nav).click()
            print("Locating Valinor training yard", flush=True)
            yard_matches = page.get_by_role("tab", name="Valinor Training Yard", exact=True)
            yard_matches.first.wait_for(state="visible")
            yard = unique_visible(yard_matches)
            if yard.get_attribute("aria-selected") != "true":
                yard.click()
            expect(yard).to_have_attribute("aria-selected", "true")
        def energy():
            return resource(page, "Energy")[0]
        open_training()
        if energy() >= 5:
            current, maximum = resource(page, "Morale")
            if current < maximum:
                refill_morale(page, budget)
                open_training()
            if not DRY:
                current, maximum = resource(page, "Morale")
                if current != maximum:
                    raise RuntimeError("Morale must be full before training")
        else:
            print("Insufficient energy; no meals purchased")
        print("Reading energy on training page", flush=True)
        starting = energy()
        print("Energy before:", starting)
        print("Locating selected stat card", flush=True)
        candidates = page.locator("article").filter(has_text=re.compile(r"^\s*" + re.escape(STAT) + r"\b"))
        candidates = candidates.filter(has=page.get_by_role("button", name="Train", exact=True)).filter(has=page.get_by_role("button", name="All", exact=True))
        candidates.first.wait_for(state="visible")
        card = unique_visible(candidates)
        stat_before = displayed_stat(card, STAT)
        if stat_before is not None:
            print(f"{STAT} base before: {stat_before:f}", flush=True)
        else:
            print("Base stat reading unavailable; training unaffected", flush=True)
        if starting < 5:
            print("Verified stat card; insufficient energy, no training")
            return
        action = "Train" if starting < 10 else "All"
        button = unique_visible(card.get_by_role("button", name=action, exact=True))
        print("Located training card:", STAT, "| Action:", action)
        if DRY:
            print("Dry run: verified training button; enabled:", button.is_enabled())
            return
        if not button.is_enabled():
            raise RuntimeError("Expected training action is unavailable")
        button.click()
        page.wait_for_timeout(2000)
        remaining = energy()
        if remaining >= starting or remaining >= 5 or starting - remaining != (starting // 5) * 5:
            raise RuntimeError("Expected energy decrease not verified; no retry attempted")
        print("Energy after:", remaining)
        print("Energy consumed:", starting - remaining)
        stat_after = displayed_stat(card, STAT)
        if stat_after is not None:
            print(f"{STAT} base after: {stat_after:f}", flush=True)
            if stat_before is not None and stat_after > stat_before:
                print(f"{STAT} base gained: {stat_after - stat_before:f}", flush=True)
            elif stat_before is not None:
                print("No positive displayed stat change verified; gain unknown", flush=True)
        else:
            print("Post-training base stat unavailable; training unaffected", flush=True)
        current, maximum = resource(page, "Morale")
        print(f"Morale after training: {current}/{maximum}; left to regenerate naturally")
        print("Meals purchased before training:", budget["meals"], "| Gold spent:", budget["gold"])
        browser.close()

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        # Avoid publishing URLs, form values or credentials from browser exceptions.
        if isinstance(e, RuntimeError):
            print(str(e), file=sys.stderr)
        else:
            frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith("train.py")]
            where = " > ".join(f"{f.name}:{f.lineno}" for f in frames)
            print("Browser operation failed: " + type(e).__name__ + " | Stage: " + where, file=sys.stderr)
        sys.exit(1)

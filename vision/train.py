import os, re, sys
from playwright.sync_api import sync_playwright

BASE = "https://kingsreach.jqnorman.com"
STAT = os.getenv("VISION_STAT", "Vitality").strip()
CHARACTER = "Apex"
DRY = os.getenv("VISION_DRY_RUN", "true").lower() != "false"
ALLOWED = {"Strength", "Agility", "Dexterity", "Intelligence", "Vitality", "Wisdom", "Defense", "Defence", "Endurance"}

def unique_visible(locator):
    matches = [x for x in locator.all() if x.is_visible()]
    if len(matches) != 1:
        raise RuntimeError("Expected exactly one visible match; found " + str(len(matches)))
    return matches[0]

def main():
    if STAT not in ALLOWED:
        raise RuntimeError("Unrecognised training stat")
    if not os.getenv("KING_USERNAME") or not os.getenv("KING_PASSWORD"):
        raise RuntimeError("Configure KING_USERNAME and KING_PASSWORD repository secrets")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.set_default_timeout(15000)
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_timeout(1500)
        if page.locator('input[type="password"]').count() == 0:
            links = page.get_by_role("link", name=re.compile(r"^(log in|login|sign in)$", re.I))
            if links.count():
                unique_visible(links).click()
        page.locator('input[type="password"]').first.wait_for(state="visible")
        unique_visible(page.locator('input[type="email"], input[name="email"], input[name="username"], input[autocomplete="username"], input[name="login"]')).fill(os.environ["KING_USERNAME"])
        unique_visible(page.locator('input[type="password"]')).fill(os.environ["KING_PASSWORD"])
        unique_visible(page.get_by_role("button", name=re.compile(r"^(log in|login|sign in)$", re.I))).click()
        page.get_by_text(CHARACTER, exact=True).first.wait_for(state="visible", timeout=25000)
        print("Character verified: Apex")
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
        yard = unique_visible(page.get_by_role("tab", name="Valinor Training Yard", exact=True))
        if yard.get_attribute("aria-selected") != "true":
            yard.click()
        if yard.get_attribute("aria-selected") != "true":
            raise RuntimeError("Valinor yard selection not verified")
        def energy():
            locator = page.get_by_role("button", name=re.compile(r"^Energy:\s*[\d,]+\s*/\s*[\d,]+$"))
            label = unique_visible(locator).inner_text()
            m = re.search(r"Energy:\s*([\d,]+)\s*/", label)
            if not m:
                raise RuntimeError("Energy reading not verified")
            return int(m.group(1).replace(",", ""))
        starting = energy()
        print("Energy before:", starting)
        if starting < 5:
            print("Not enough energy; skipped")
            return
        page.get_by_text(STAT, exact=True).first.wait_for(state="visible")
        heading = unique_visible(page.get_by_text(STAT, exact=True))
        card = heading.locator("xpath=ancestor::*[.//button[normalize-space(.)='All'] and .//button[normalize-space(.)='Train']][1]")
        action = "Train" if starting < 10 else "All"
        button = unique_visible(card.get_by_role("button", name=action, exact=True))
        print("Located training card:", STAT, "| Action:", action)
        if not button.is_enabled():
            print("Training unavailable; no action taken")
            return
        if DRY:
            print("Dry run: verified training button; no energy spent")
            return
        button.click()
        page.wait_for_timeout(2000)
        remaining = energy()
        if remaining >= starting or remaining >= 5 or (action == "Train" and starting - remaining != 5):
            raise RuntimeError("Expected energy decrease not verified; no retry attempted")
        print("Energy after:", remaining)
        print("Energy consumed:", starting - remaining)
        browser.close()

if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        # Avoid publishing URLs, form values or credentials from browser exceptions.
        if isinstance(e, RuntimeError):
            print(str(e), file=sys.stderr)
        else:
            print("Browser operation failed: " + type(e).__name__, file=sys.stderr)
        sys.exit(1)

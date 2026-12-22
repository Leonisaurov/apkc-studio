"""Test the explicit staging-only pin without changing Pages."""
import importlib.util
import tempfile
from pathlib import Path
import unittest
import hashlib

SCRIPT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("evolution_pins", SCRIPT / "evolution-pins.py")
pins = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pins)


class EvolutionPin(unittest.TestCase):
    def test_literal_isolated_from_pages(self):
        original = SCRIPT.parent / "workflows/github-pages.yml"
        data = original.read_bytes()
        with tempfile.TemporaryDirectory() as d:
            github = Path(d)
            (github / "workflows").mkdir()
            pages = github / "workflows/github-pages.yml"
            pages.write_bytes(data)
            common = pins.evolution_pins(github)
            candidate = github / "emulator-evolution-pin.txt"
            candidate.write_text("a" * 40 + "\n")
            changed = pins.evolution_pins(github)
            self.assertEqual(changed, {**common, "emulator": "a" * 40})
            self.assertEqual(pages.read_bytes(), data)
            for malformed in ("main\n", "a" * 40, "a" * 40 + "\nextra\n", "A" * 40 + "\n"):
                candidate.write_text(malformed)
                with self.assertRaises(SystemExit):
                    pins.evolution_pins(github)
            candidate.unlink()
            candidate.symlink_to(github / "missing")
            with self.assertRaises(SystemExit):
                pins.evolution_pins(github)
        self.assertEqual(hashlib.sha256(original.read_bytes()).digest(), hashlib.sha256(data).digest())


if __name__ == "__main__":
    unittest.main()

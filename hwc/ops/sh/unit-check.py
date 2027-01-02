"""unit-check.py <plist> <link> <release> <label>: run the unit's own command, as launchd would, from <release> instead of <link>, with
--check appended. The entry answers 0 when it could serve (imports, config, files): a switch to one that cannot is refused before any
downtime. Stdlib only, and old Python: the host runs it with its system python3."""

import os
import plistlib
import re
import subprocess
import sys

plist, link, release = sys.argv[1:4]
with open(plist, "rb") as f:
    unit = plistlib.load(f)


def there(text: str) -> str:
    return re.sub(re.escape(link) + r"(?=/|:|$)", release, text)


env = {"HOME": os.environ["HOME"], "USER": os.environ.get("USER", ""), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"}
env.update({k: there(v) for k, v in unit.get("EnvironmentVariables", {}).items()})
done = subprocess.run([there(a) for a in unit["ProgramArguments"]] + ["--check"], env=env, cwd=there(unit.get("WorkingDirectory", "/")), timeout=60)
sys.exit(done.returncode)

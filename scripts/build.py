"""Build loadable Brave/Firefox directories and ZIPs without dependencies."""
import json
from pathlib import Path
import shutil
import zipfile

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ('background.js', 'app.html', 'app.js', 'page.js', 'answers.js', 'style.css')
BASE = {
    'manifest_version': 3,
    'name': 'Coursera AI Answers',
    'version': '0.7.5',
    'description': 'An in-page AI answer panel for quizzes across Coursera courses.',
    'permissions': ['activeTab', 'scripting', 'storage'],
    # Loopback is optional too: the local CLI bridge (ADR 0006). No localhost, nothing in required permissions.
    'optional_host_permissions': ['https://*/*', 'http://127.0.0.1/*'],
    'action': {'default_title': 'Решить тест с ИИ'},
    'options_ui': {'page': 'app.html', 'open_in_tab': True},
    'content_security_policy': {'extension_pages': "script-src 'self'; object-src 'none'"},
    'web_accessible_resources': [{
        'resources': ['app.html', 'app.js', 'answers.js', 'style.css'],
        'matches': ['https://coursera.org/*', 'https://*.coursera.org/*'],
    }],
}

for browser in ('brave', 'firefox'):
    target = ROOT / 'dist' / browser
    target.mkdir(parents=True, exist_ok=True)
    manifest = dict(BASE)
    if browser == 'brave':
        manifest['minimum_chrome_version'] = '102'
        manifest['background'] = {'service_worker': 'background.js'}
    else:
        # Firefox 115-127 supports optional hosts under optional_permissions;
        # optional_host_permissions was introduced in Firefox 128.
        manifest.pop('optional_host_permissions')
        manifest['optional_permissions'] = ['https://*/*', 'http://127.0.0.1/*']
        manifest['background'] = {'scripts': ['page.js', 'background.js']}
        manifest['browser_specific_settings'] = {'gecko': {
            'id': 'coursera-ai-answers@example.org', 'strict_min_version': '115.0',
        }}
    (target / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    for asset in ASSETS:
        shutil.copyfile(ROOT / 'extension' / asset, target / asset)
    with zipfile.ZipFile(ROOT / 'dist' / f'{browser}.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for asset in (*ASSETS, 'manifest.json'):
            archive.write(target / asset, asset)
    print(f'Built dist/{browser}/ and dist/{browser}.zip')

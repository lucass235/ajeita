"""Identify the access restriction on a public Instagram post page."""

import json
import re
import sys

from curl_cffi import requests


def is_age_restricted(page, shortcode):
    for script in re.findall(r'<script\b[^>]*\btype="application/json"[^>]*>(.*?)</script>', page, re.S):
        try:
            pending = [json.loads(script)]
        except ValueError:
            continue
        while pending:
            value = pending.pop()
            if isinstance(value, list):
                pending.extend(value)
            elif isinstance(value, dict):
                ruling = value.get('gating_ruling')
                if (value.get('code') == shortcode and isinstance(ruling, dict)
                        and ruling.get('title') == 'Age-restricted content'):
                    return True
                pending.extend(value.values())
    return False


if __name__ == '__main__':
    shortcode = sys.argv[1]
    if not re.fullmatch(r'[A-Za-z0-9_-]+', shortcode):
        sys.exit('Invalid Instagram shortcode')
    response = requests.get(f'https://www.instagram.com/p/{shortcode}/', impersonate='chrome',
                            timeout=10, allow_redirects=False)
    if response.ok and is_age_restricted(response.text, shortcode):
        print('AGE_RESTRICTED')

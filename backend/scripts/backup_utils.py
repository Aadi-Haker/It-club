"""Helpers shared by operator-run backup commands."""

import os
import re
from pathlib import Path


SAFE_PROCESS_ENVIRONMENT_KEYS=frozenset({
    'PATH','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','HOME','USERPROFILE','LANG','LC_ALL',
})
SAFE_LIBPQ_ENVIRONMENT_KEYS=frozenset({
    'PGAPPNAME','PGCHANNELBINDING','PGCONNECT_TIMEOUT','PGGSSENCMODE','PGSSLCERT','PGSSLKEY',
    'PGSSLMODE','PGSSLROOTCERT','PGTARGETSESSIONATTRS',
})
AGE_RECIPIENT_CHARACTERS='qpzry9x8gf2tvdw0s3jn54khce6mua7l'
LEGACY_AGE_RECIPIENT=re.compile(rf'age1[{AGE_RECIPIENT_CHARACTERS}]{{58}}\Z')
POST_QUANTUM_AGE_RECIPIENT=re.compile(rf'age1pq1[{AGE_RECIPIENT_CHARACTERS}]{{1952}}\Z')


def minimal_process_environment(inherited_environment=None,include_libpq=False):
    source=os.environ if inherited_environment is None else inherited_environment
    allowed=SAFE_PROCESS_ENVIRONMENT_KEYS
    if include_libpq: allowed=allowed|SAFE_LIBPQ_ENVIRONMENT_KEYS
    return {key:value for key,value in source.items() if key in allowed}


def is_supported_age_recipient(value):
    return isinstance(value,str) and (LEGACY_AGE_RECIPIENT.fullmatch(value) is not None
                                       or POST_QUANTUM_AGE_RECIPIENT.fullmatch(value) is not None)


def is_post_quantum_age_recipient(value):
    return isinstance(value,str) and POST_QUANTUM_AGE_RECIPIENT.fullmatch(value) is not None


def publish_new_file(source, destination):
    """Atomically publish a same-filesystem file without replacing a destination."""
    source = Path(source)
    destination = Path(destination)
    try:
        os.link(source, destination)
    except FileExistsError as error:
        raise RuntimeError('A backup with the generated name already exists; retry the operation.') from error
    source.unlink()
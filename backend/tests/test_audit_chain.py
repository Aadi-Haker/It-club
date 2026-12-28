from app.audit_chain import AUDIT_CHAIN_GENESIS, audit_entry_hash, canonical_audit_entry, redact_audit_detail


def test_audit_entry_hash_changes_when_authenticated_fields_change():
    entry = canonical_audit_entry(
        'account:1', 'read', 'record_set', 'membership', '', 'admin', '/admin/memberships',
        'source-hash', 'success', '2026-12-28T00:00:00+00:00',
    )
    first = audit_entry_hash(AUDIT_CHAIN_GENESIS, entry)
    altered = canonical_audit_entry(
        'account:1', 'read', 'record_set', 'membership', '', 'admin', '/admin/memberships',
        'different-source-hash', 'success', '2026-12-28T00:00:00+00:00',
    )

    assert first != audit_entry_hash(AUDIT_CHAIN_GENESIS, altered)
    assert first == audit_entry_hash(AUDIT_CHAIN_GENESIS, entry)


def test_audit_chain_links_each_entry_to_previous_hash():
    first_entry = canonical_audit_entry(
        'anonymous', 'failed_login', 'auth', 'login', '', 'anonymous', '/admin',
        'source-hash', 'failure', '2026-12-28T00:00:00+00:00',
    )
    second_entry = canonical_audit_entry(
        'account:1', 'login', 'session', '', '', 'admin', '',
        'source-hash', 'success', '2026-12-28T00:01:00+00:00',
    )
    first_hash = audit_entry_hash(AUDIT_CHAIN_GENESIS, first_entry)

    assert audit_entry_hash(first_hash, second_entry) != audit_entry_hash(AUDIT_CHAIN_GENESIS, second_entry)


def test_audit_redaction_masks_plain_authorization_values_and_personal_data():
    detail = redact_audit_detail('authorization=Bearer very-secret-value, contact=student@example.test, phone=9812345678')

    assert 'very-secret-value' not in detail
    assert 'student@example.test' not in detail
    assert '9812345678' not in detail
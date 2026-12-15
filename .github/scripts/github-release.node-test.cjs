const assert = require('node:assert/strict');
const {hash} = require('node:crypto');
const {test} = require('node:test');
const release = require('./github-release.cjs');

const archive = Buffer.from('checked package');
const checked = {archive, integrity: `sha512-${hash('sha512', archive, 'base64')}`};
const name = 'datalens-mcp-0.2.0.tgz';

function fixture({ref, existing, refError, releaseError, annotated} = {}) {
    const created = [];
    const uploaded = [];
    const context = {repo: {owner: 'datalens-tech', repo: 'datalens-mcp'}, sha: 'checked-commit'};
    const github = {
        rest: {
            git: {
                async getRef() {
                    if (refError) throw refError;
                    if (!ref) throw Object.assign(new Error('Not found'), {status: 404});
                    return {data: {object: ref}};
                },
                async getTag() {
                    return {data: {object: annotated}};
                },
            },
            repos: {
                async getReleaseByTag() {
                    if (releaseError) throw releaseError;
                    if (!existing) throw Object.assign(new Error('Not found'), {status: 404});
                    return {data: existing};
                },
                async createRelease(input) {
                    created.push(input);
                    return {data: {id: 42, assets: [], html_url: 'https://example.com/release'}};
                },
                async uploadReleaseAsset(input) {
                    uploaded.push(input);
                },
            },
        },
    };
    return {github, context, version: '0.2.0', created, uploaded};
}

test('preflight does not create a tag or release', async () => {
    const input = fixture();
    await release(input);
    assert.deepEqual(input.created, []);
});

test('release targets the checked commit and uses generated notes', async () => {
    const input = fixture();
    await release({...input, ...checked});
    assert.equal(input.uploaded.length, 1);
    assert.equal(input.uploaded[0].release_id, 42);
    assert.equal(input.uploaded[0].name, name);
    assert.equal(input.uploaded[0].data, archive);
    assert.deepEqual(input.created, [
        {
            owner: 'datalens-tech',
            repo: 'datalens-mcp',
            tag_name: 'v0.2.0',
            target_commitish: 'checked-commit',
            name: 'v0.2.0',
            generate_release_notes: true,
            make_latest: 'legacy',
        },
    ]);
});

test('retry completes a release for an existing matching tag', async () => {
    const input = fixture({ref: {type: 'commit', sha: 'checked-commit'}});
    await release({...input, ...checked});
    assert.equal(input.created.length, 1);
});

test('retry attaches a missing package to an existing stable release', async () => {
    const input = fixture({
        ref: {type: 'tag', sha: 'annotated-tag'},
        annotated: {type: 'commit', sha: 'checked-commit'},
        existing: {
            id: 43,
            assets: [],
            draft: false,
            prerelease: false,
            html_url: 'https://example.com/release',
        },
    });
    await release({...input, ...checked});
    assert.deepEqual(input.created, []);
    assert.equal(input.uploaded[0].release_id, 43);
});

test('retry preserves a matching asset and rejects conflicting bytes', async () => {
    const asset = {name, state: 'uploaded', digest: `sha256:${hash('sha256', archive)}`};
    const input = fixture({
        ref: {type: 'commit', sha: 'checked-commit'},
        existing: {assets: [asset]},
    });
    await release({...input, ...checked});
    asset.digest = 'sha256:other';
    await assert.rejects(release({...input, ...checked}), /conflicts/);
    assert.deepEqual(input.uploaded, []);
});

test('a tampered download fails before creating a release', async () => {
    const input = fixture();
    await assert.rejects(
        release({...input, ...checked, archive: Buffer.from('other')}),
        /integrity/,
    );
    assert.deepEqual(input.created, []);
    assert.deepEqual(input.uploaded, []);
});

for (const persistRelease of [true, false]) {
    test(
        persistRelease
            ? 'retry preserves a release created before its response was lost'
            : 'retry completes a release after tag creation persisted before failure',
        async () => {
            const input = fixture();
            const state = {ref: undefined, existing: undefined, attempts: 0};
            input.github.rest.git.getRef = async () => {
                if (!state.ref) throw Object.assign(new Error('Not found'), {status: 404});
                return {data: {object: state.ref}};
            };
            input.github.rest.repos.getReleaseByTag = async () => {
                if (!state.existing) throw Object.assign(new Error('Not found'), {status: 404});
                return {data: state.existing};
            };
            input.github.rest.repos.createRelease = async (request) => {
                state.attempts++;
                input.created.push(request);
                state.ref = {type: 'commit', sha: request.target_commitish};
                if (persistRelease || state.attempts > 1) {
                    state.existing = {
                        id: 44,
                        assets: [],
                        draft: false,
                        prerelease: false,
                        html_url: 'https://example.com/release',
                    };
                }
                if (state.attempts === 1) throw new Error('Release response lost');
                return {data: state.existing};
            };

            await assert.rejects(release({...input, ...checked}), /Release response lost/);
            const persistedRef = state.ref;
            const persistedRelease = state.existing;
            await release(input);
            await release({...input, ...checked});
            await release({...input, ...checked});

            assert.equal(state.ref.sha, input.context.sha);
            assert.equal(state.attempts, persistRelease ? 1 : 2);
            if (persistRelease) {
                assert.equal(state.ref, persistedRef);
                assert.equal(state.existing, persistedRelease);
            }
            assert.ok(
                input.created.every((request) => request.target_commitish === input.context.sha),
            );
        },
    );
}

test('conflicting tag blocks publishing and release creation', async () => {
    const input = fixture({ref: {type: 'commit', sha: 'different-commit'}});
    await assert.rejects(release({...input, ...checked}), /does not point to the workflow commit/);
    assert.deepEqual(input.created, []);
});

test('unstable release metadata is rejected when returned by GitHub', async () => {
    const input = fixture({ref: {type: 'commit', sha: 'checked-commit'}, existing: {draft: true}});
    await assert.rejects(release(input), /published stable release/);
});

test('GitHub permission and server errors are not treated as missing objects', async () => {
    for (const status of [403, 500]) {
        await assert.rejects(
            release(fixture({refError: Object.assign(new Error('API failure'), {status})})),
            /API failure/,
        );
        await assert.rejects(
            release(fixture({releaseError: Object.assign(new Error('API failure'), {status})})),
            /API failure/,
        );
    }
});

const {hash} = require('node:crypto');

module.exports = async function githubRelease({github, context, version, archive, integrity}) {
    const {owner, repo} = context.repo;
    const tag = `v${version}`;
    let ref;
    try {
        ref = (await github.rest.git.getRef({owner, repo, ref: `tags/${tag}`})).data;
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    if (ref) {
        let object = ref.object;
        for (let depth = 0; object.type === 'tag' && depth < 10; depth++) {
            object = (await github.rest.git.getTag({owner, repo, tag_sha: object.sha})).data.object;
        }
        if (object.type !== 'commit' || object.sha !== context.sha) {
            throw new Error(`Tag ${tag} does not point to the workflow commit ${context.sha}`);
        }
    }

    let existing;
    try {
        existing = (await github.rest.repos.getReleaseByTag({owner, repo, tag})).data;
    } catch (error) {
        if (error.status !== 404) throw error;
    }
    if (existing) {
        if (!ref || existing.draft || existing.prerelease) {
            throw new Error(
                `Release ${tag} must be a published stable release with a matching tag`,
            );
        }
        console.log(`Release ${tag} already exists: ${existing.html_url}`);
    }
    if (!archive) return;
    if (`sha512-${hash('sha512', archive, 'base64')}` !== integrity) {
        throw new Error('Downloaded archive does not match the published package integrity');
    }
    if (!existing) {
        const {data} = await github.rest.repos.createRelease({
            owner,
            repo,
            tag_name: tag,
            target_commitish: context.sha,
            name: tag,
            generate_release_notes: true,
            make_latest: 'legacy',
        });
        existing = data;
        console.log(`Created release ${tag}: ${data.html_url}`);
    }

    const name = `datalens-mcp-${version}.tgz`;
    const asset = existing.assets.find((item) => item.name === name);
    if (asset) {
        if (asset.state !== 'uploaded' || asset.digest !== `sha256:${hash('sha256', archive)}`) {
            throw new Error(`Existing release asset ${name} conflicts with the checked package`);
        }
        return;
    }
    await github.rest.repos.uploadReleaseAsset({
        owner,
        repo,
        release_id: existing.id,
        name,
        data: archive,
        headers: {'content-type': 'application/gzip'},
    });
};

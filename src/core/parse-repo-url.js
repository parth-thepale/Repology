/**
 * Validates and normalizes GitHub repository inputs into a canonical owner and repo pair.
 *
 * Supported formats:
 * - "owner/repo"
 * - "https://github.com/owner/repo"
 * - "https://github.com/owner/repo/"
 * - "https://github.com/owner/repo.git"
 * - "git@github.com:owner/repo.git"
 * - "https://github.com/owner/repo/tree/main" (normalizes to root owner/repo)
 *
 * Rejects:
 * - Empty or whitespace inputs
 * - Non-GitHub domains (e.g. github.com.example.org, gitlab.com)
 * - Missing owner or repo segments
 * - Malformed URLs
 */

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);

// GitHub usernames/orgs: alphanumeric, hyphens, underscores (no dots to prevent domain-spoof shorthands).
// Repositories: alphanumeric, hyphens, underscores, dots (excluding "." and "..").
const OWNER_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;
const REPO_REGEX = /^[a-zA-Z0-9_.-]+$/;

/**
 * @param {string} input - Raw input string from the user.
 * @returns {{ ok: true, data: { owner: string, repo: string, fullName: string, canonicalUrl: string } } | { ok: false, error: string }}
 */
export function parseRepoUrl(input) {
  if (typeof input !== 'string') {
    return {
      ok: false,
      error: 'Enter a GitHub repository URL or owner/repo, such as vitejs/vite.',
    };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Enter a GitHub repository URL or owner/repo, such as vitejs/vite.',
    };
  }

  let owner = '';
  let repo = '';

  // Check if it's an SSH URL e.g. git@github.com:owner/repo.git
  const sshMatch = trimmed.match(/^git@([^:]+):(.*)$/i);
  if (sshMatch) {
    const sshHost = sshMatch[1].toLowerCase();
    if (!GITHUB_HOSTS.has(sshHost)) {
      return {
        ok: false,
        error: 'Only public repositories on github.com are supported in this version.',
      };
    }
    const pathPart = sshMatch[2].replace(/[?#].*$/, '');
    const segments = pathPart.split('/').map((s) => s.trim()).filter(Boolean);
    if (segments.length === 2) {
      owner = segments[0];
      repo = segments[1];
    }
  } else if (trimmed.includes('://') || trimmed.startsWith('//')) {
    // Has a scheme or protocol-relative
    try {
      const url = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
      const host = url.hostname.toLowerCase();

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return {
          ok: false,
          error: 'Only HTTP/HTTPS GitHub URLs or owner/repo shorthand are supported.',
        };
      }

      if (url.username || url.password) {
        return {
          ok: false,
          error: 'URLs with embedded credentials are not supported.',
        };
      }

      if (!GITHUB_HOSTS.has(host)) {
        return {
          ok: false,
          error: 'Only public repositories on github.com are supported in this version.',
        };
      }

      // Path segments
      const segments = url.pathname.split('/').map((s) => s.trim()).filter(Boolean);
      if (segments.length < 2) {
        return {
          ok: false,
          error: 'Enter a GitHub repository URL or owner/repo, such as vitejs/vite.',
        };
      }

      owner = segments[0];
      repo = segments[1];
    } catch {
      return {
        ok: false,
        error: 'Enter a valid URL or owner/repo format, such as vitejs/vite.',
      };
    }
  } else if (trimmed.includes('/')) {
    // Candidate for owner/repo or github.com/owner/repo (with optional trailing slashes)
    const cleaned = trimmed.replace(/\/+$/, '');
    const githubPrefixMatch = cleaned.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i);
    const segments = (githubPrefixMatch ? githubPrefixMatch[1] : cleaned)
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);

    if (!githubPrefixMatch && segments[0]?.includes('.')) {
      return {
        ok: false,
        error: 'Only public repositories on github.com are supported in this version.',
      };
    }

    if (githubPrefixMatch ? segments.length >= 2 : segments.length === 2) {
      owner = segments[0];
      repo = segments[1];
    }
  }

  // Strip trailing query/hash characters before .git suffix
  repo = repo.replace(/[?#].*$/, '');
  if (repo.endsWith('.git')) {
    repo = repo.slice(0, -4);
  }

  if (!owner || !repo) {
    return {
      ok: false,
      error: 'Enter a GitHub repository URL or owner/repo, such as vitejs/vite.',
    };
  }

  // Validate owner and repo format and reject path-traversal segments
  if (
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !OWNER_REGEX.test(owner) ||
    !REPO_REGEX.test(repo)
  ) {
    return {
      ok: false,
      error: 'Repository path contains invalid characters. Expected format: owner/repo.',
    };
  }

  const fullName = `${owner}/${repo}`;
  const canonicalUrl = `https://github.com/${owner}/${repo}`;

  return {
    ok: true,
    data: {
      owner,
      repo,
      fullName,
      canonicalUrl,
    },
  };
}

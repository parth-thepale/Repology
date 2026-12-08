import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { updateSeoMeta } from '../src/main.js';

describe('SEO & Responsive Metadata Verification', () => {
  beforeEach(() => {
    // Setup clean mock DOM head
    document.title = 'DEFAULT_TITLE';
    document.head.innerHTML = `
      <meta name="description" content="Default description" />
      <meta property="og:title" content="Default OG Title" />
      <meta property="og:description" content="Default OG Desc" />
      <meta property="og:url" content="https://repology.vercel.app/" />
      <meta name="twitter:title" content="Default Twitter Title" />
      <meta name="twitter:description" content="Default Twitter Desc" />
      <link rel="canonical" href="https://repology.vercel.app/" />
    `;
  });

  it('dynamically updates document title, description, and canonical URL', () => {
    updateSeoMeta({
      title: 'FACEBOOK/REACT // REPOLOGY_TELEMETRY',
      description: 'The library for web and native user interfaces.',
      canonicalUrl: 'https://repology.vercel.app/?target=facebook/react',
      ogTitle: 'facebook/react // Repository Orientation',
      ogDescription: 'The library for web and native user interfaces.',
    });

    expect(document.title).toBe('FACEBOOK/REACT // REPOLOGY_TELEMETRY');
    expect(document.querySelector('meta[name="description"]').getAttribute('content')).toBe(
      'The library for web and native user interfaces.'
    );
    expect(document.querySelector('meta[property="og:title"]').getAttribute('content')).toBe(
      'facebook/react // Repository Orientation'
    );
    expect(document.querySelector('link[rel="canonical"]').getAttribute('href')).toBe(
      'https://repology.vercel.app/?target=facebook/react'
    );
    expect(document.querySelector('meta[property="og:url"]').getAttribute('content')).toBe(
      'https://repology.vercel.app/?target=facebook/react'
    );
  });

  it('verifies robots.txt exists with valid crawler directives and sitemap link', () => {
    const robotsPath = path.resolve(__dirname, '../public/robots.txt');
    expect(fs.existsSync(robotsPath)).toBe(true);
    const content = fs.readFileSync(robotsPath, 'utf-8');
    expect(content).toContain('User-agent: *');
    expect(content).toContain('Allow: /');
    expect(content).toContain('Sitemap: https://repology.vercel.app/sitemap.xml');
  });

  it('verifies sitemap.xml exists with valid schema and deep-linked targets', () => {
    const sitemapPath = path.resolve(__dirname, '../public/sitemap.xml');
    expect(fs.existsSync(sitemapPath)).toBe(true);
    const content = fs.readFileSync(sitemapPath, 'utf-8');
    expect(content).toContain('https://repology.vercel.app/');
    expect(content).toContain('https://repology.vercel.app/?target=vitejs/vite');
    expect(content).toContain('https://repology.vercel.app/?target=vercel/next.js');
    expect(content).toContain('https://repology.vercel.app/?target=torvalds/linux');
  });

  it('includes canonical Hub routes in sitemap.xml while keeping query-string Hub variants absent and XML valid', () => {
    const sitemapPath = path.resolve(__dirname, '../public/sitemap.xml');
    const content = fs.readFileSync(sitemapPath, 'utf-8');
    const xml = new DOMParser().parseFromString(content, 'application/xml');

    expect(xml.querySelector('parsererror')).toBeNull();
    expect(xml.documentElement?.tagName).toBe('urlset');
    expect(xml.documentElement?.namespaceURI).toBe('http://www.sitemaps.org/schemas/sitemap/0.9');

    const locs = [...xml.querySelectorAll('url > loc')].map((el) => el.textContent.trim());

    const expectedCoreUrls = [
      'https://repology.vercel.app/',
      'https://repology.vercel.app/?target=vitejs/vite',
      'https://repology.vercel.app/?target=vercel/next.js',
      'https://repology.vercel.app/?target=facebook/react',
      'https://repology.vercel.app/?target=torvalds/linux',
      'https://repology.vercel.app/?target=fastapi/fastapi',
    ];
    for (const url of expectedCoreUrls) {
      expect(locs).toContain(url);
    }

    const expectedHubUrls = [
      'https://repology.vercel.app/hub',
      'https://repology.vercel.app/hub/repos',
      'https://repology.vercel.app/hub/issues',
    ];
    for (const url of expectedHubUrls) {
      expect(locs).toContain(url);
    }

    expect(locs).toHaveLength(expectedCoreUrls.length + expectedHubUrls.length);
    const hubQueryUrls = locs.filter((raw) => {
      const parsed = new URL(raw);
      return parsed.pathname.startsWith('/hub') && (parsed.search !== '' || parsed.hash !== '');
    });
    expect(hubQueryUrls).toEqual([]);
  });

  it('verifies index.html has Schema.org JSON-LD structured data, viewport-fit=cover, and 1200x630 PNG OpenGraph preview', () => {
    const indexPath = path.resolve(__dirname, '../index.html');
    const html = fs.readFileSync(indexPath, 'utf-8');
    expect(html).toContain('application/ld+json');
    expect(html).toContain('WebApplication');
    expect(html).toContain('SearchAction');
    expect(html).toContain('og:locale');
    expect(html).toContain('https://repology.vercel.app/og-image.png');
    expect(html).toContain('image/png');
    expect(html).toContain('canonical');
    expect(html).toContain('maximum-scale=5.0');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('<h1 class="hero-headline">');
    expect(html).not.toContain('<h3 class="bento-title">');
  });

  it('verifies og-image.png exists as a real 1200x630 PNG for social previews', () => {
    const ogPngPath = path.resolve(__dirname, '../public/og-image.png');
    expect(fs.existsSync(ogPngPath)).toBe(true);
    const buf = fs.readFileSync(ogPngPath);
    expect(buf.readUInt32BE(16)).toBe(1200);
    expect(buf.readUInt32BE(20)).toBe(630);
  });
});

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, statSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import {
  credentialsPath,
  endpoint,
  failureOf,
  fake,
  runOk,
  setUp,
  tearDown,
  vertexEndpoint,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import { fakeTools } from './fake-tools.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

describe('keepsake login', () => {
  it('stores a key the provider accepts where only the owner can read it', async () => {
    await rm(credentialsPath());
    fake.stdin = `${fakeModels.key}\n`;
    const result = await runOk(
      'login',
      'azure',
      '--endpoint',
      `${endpoint}/openai/deployments/`,
    );
    expect(result).toEqual({
      provider: 'azure',
      signedIn: true,
      endpoint,
      models: 1,
    });
    expect(JSON.parse(await readFile(credentialsPath(), 'utf8'))).toEqual({
      azure: { endpoint, apiKey: fakeModels.key },
    });
    expect(statSync(credentialsPath()).mode % 0o1000).toBe(0o600);
  });

  it('keeps the old key when the provider refuses the new one', async () => {
    fake.stdin = 'wrong';
    const failure = await failureOf('login', 'azure');
    expect(failure._tag).toBe('NotSignedIn');
    expect(failure.message).not.toContain('wrong');
    expect(await readFile(credentialsPath(), 'utf8')).toContain(fakeModels.key);
  });

  it('keeps the keys of other providers', async () => {
    fake.stdin = fakeModels.key;
    await runOk('login', 'openai');
    const stored = JSON.parse(await readFile(credentialsPath(), 'utf8'));
    expect(stored).toEqual({
      azure: { endpoint, apiKey: fakeModels.key },
      openai: { endpoint: null, apiKey: fakeModels.key },
      vertex: { endpoint: vertexEndpoint, apiKey: fakeModels.key },
    });
  });

  it('stores a Vertex AI key with the address of its project', async () => {
    await rm(credentialsPath());
    fake.stdin = fakeModels.key;
    const result = await runOk(
      'login',
      'vertex',
      '--project',
      'example-project',
    );
    expect(result).toMatchObject({ endpoint: vertexEndpoint, models: 1 });
    expect(JSON.parse(await readFile(credentialsPath(), 'utf8'))).toEqual({
      vertex: { endpoint: vertexEndpoint, apiKey: fakeModels.key },
    });
  });

  it('asks for the Google Cloud project of a Vertex AI key', async () => {
    await rm(credentialsPath());
    fake.stdin = fakeModels.key;
    const failure = await failureOf('login', 'vertex');
    expect(failure.message).toContain('--project');
  });

  it('refuses a project that isn’t a Google Cloud project ID', async () => {
    fake.stdin = fakeModels.key;
    const failure = await failureOf(
      'login',
      'vertex',
      '--project',
      'My Project',
    );
    expect(failure._tag).toBe('InvalidInput');
  });

  it.each(['', 'two words'])('refuses %j as a key', async (key) => {
    fake.stdin = key;
    expect((await failureOf('login', 'azure'))._tag).toBe('InvalidInput');
  });

  it('asks for the address of the Azure resource', async () => {
    await rm(credentialsPath());
    fake.stdin = fakeModels.key;
    const failure = await failureOf('login', 'azure');
    expect(failure.message).toContain('--endpoint');
  });

  it.each(['http://example.openai.azure.com', 'example'])(
    'refuses %s as an endpoint',
    async (address) => {
      fake.stdin = fakeModels.key;
      const failure = await failureOf('login', 'azure', '--endpoint', address);
      expect(failure._tag).toBe('InvalidInput');
    },
  );
});

describe('keepsake status and logout', () => {
  it('shows which providers have a key', async () => {
    expect(await runOk('status')).toEqual({
      providers: [
        { provider: 'azure', signedIn: true },
        { provider: 'openai', signedIn: true },
        { provider: 'anthropic', signedIn: false },
        { provider: 'google', signedIn: false },
        { provider: 'vertex', signedIn: true },
        { provider: 'claude', signedIn: false },
        { provider: 'codex', signedIn: false },
      ],
    });
  });

  it('shows which programs are signed in to a subscription', async () => {
    fakeTools.isSubscribed = true;
    const { providers } = await runOk('status');
    expect(providers).toContainEqual({ provider: 'claude', signedIn: true });
    expect(providers).toContainEqual({ provider: 'codex', signedIn: true });
  });

  it('removes a key', async () => {
    expect(await runOk('logout', 'azure')).toEqual({
      provider: 'azure',
      signedIn: false,
      removedKey: true,
    });
    expect(existsSync(credentialsPath())).toBe(true);
    expect(
      JSON.parse(await readFile(credentialsPath(), 'utf8')),
    ).not.toHaveProperty('azure');
    expect((await runOk('logout', 'azure')).removedKey).toBe(false);
  });
});

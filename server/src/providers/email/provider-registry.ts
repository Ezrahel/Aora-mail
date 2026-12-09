import type { EmailProvider } from './email-provider.interface';
import { mailcowProvider } from './mailcow/mailcow.provider';

// Application modules depend on this contract, never a concrete provider.
// Tests replace the provider with setEmailProvider().
let activeProvider: EmailProvider = mailcowProvider;
export function getEmailProvider(): EmailProvider { return activeProvider; }
export function setEmailProvider(provider: EmailProvider): void { activeProvider = provider; }

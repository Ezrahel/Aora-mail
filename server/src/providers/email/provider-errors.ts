import { AppError } from '../../common/errors/app-error';
import { MailcowError } from './mailcow/mailcow.client';

/**
 * Translates a mail-server failure into a customer-safe AppError.
 * Customers never see Mailcow message keys, hostnames or IPs; operators get
 * the precise reason from logs, ProvisioningJob.error and the admin endpoints.
 */
export function toCustomerError(err: unknown, fallback = 'The email service could not complete this request. Please try again shortly.'): AppError {
  if (err instanceof AppError) return err;
  if (!(err instanceof MailcowError)) return new AppError(502, 'PROVIDER_ERROR', fallback);

  switch (err.kind) {
    case 'not_configured':
    case 'auth_failed':
    case 'ip_not_allowed':
    case 'read_only_key':
      return new AppError(503, 'SERVICE_UNAVAILABLE', 'Email management is temporarily unavailable. Our team has been notified.');
    case 'timeout':
    case 'network':
    case 'http_error':
    case 'invalid_response':
      return new AppError(502, 'PROVIDER_ERROR', fallback);
    case 'rejected':
      break;
  }

  if (err.has('password_complexity')) {
    return new AppError(422, 'VALIDATION_ERROR', 'That password does not meet the mail server\'s password policy. Use a longer password mixing letters, numbers and symbols.', { password: 'Password too weak' });
  }
  if (err.has('object_exists') || err.has('is_alias_or_mailbox') || err.has('alias_invalid')) {
    return new AppError(409, 'CONFLICT', 'That address is already in use.', { localPart: 'Address already in use' });
  }
  if (err.has('domain_exists')) {
    return new AppError(409, 'CONFLICT', 'This domain is already set up on the mail server.');
  }
  if (err.has('max_mailbox_exceeded')) {
    return new AppError(403, 'MAILBOX_LIMIT_EXCEEDED', 'Your plan\'s mailbox limit has been reached.');
  }
  if (err.has('mailbox_quota_exceeded') || err.has('max_quota_in_use')) {
    return new AppError(422, 'QUOTA_EXCEEDED', 'That storage size is not available for this domain.');
  }
  if (err.has('max_alias_exceeded')) {
    return new AppError(403, 'ENTITLEMENT_DENIED', 'The alias limit for this domain has been reached.');
  }
  if (err.has('goto_invalid') || err.has('external_goto_denied')) {
    return new AppError(422, 'VALIDATION_ERROR', 'One of the destination addresses is not accepted.', { destination: 'Invalid destination' });
  }
  if (err.has('domain_not_empty')) {
    return new AppError(409, 'CONFLICT', 'Remove all mailboxes on this domain before deleting it.');
  }
  return new AppError(502, 'PROVIDER_ERROR', fallback);
}

/** A short, secret-free description for ProvisioningJob.error / audit metadata. */
export function describeFailure(err: unknown): string {
  if (err instanceof MailcowError) {
    return `${err.kind}${err.codes.length ? `: ${err.codes.join(',')}` : ''}${err.observedIp ? ` (mailcow saw ${err.observedIp})` : ''}`;
  }
  if (err instanceof AppError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message.slice(0, 300) : 'unknown error';
}

// The gateway's error contract (Gateway.cs GatewayError): a code the tools pass on, and a sentence the model reads.
export type GatewayCode =
  | 'not_attached' | 'no_gateway' | 'not_found' | 'bad_request' | 'file_executing' | 'read_only' | 'unsaved_file'
  | 'internal' | 'no_engine' | 'not_available';

export class GatewayError extends Error {
  constructor(public code: GatewayCode, message: string) {
    super(message);
  }
}

export const NOT_ATTACHED_MSG = 'No sequence file is open. Open or create one in Test Sequencer.';
export const RUNNING_MSG = 'This sequence file is running. Try again when the execution ends.';

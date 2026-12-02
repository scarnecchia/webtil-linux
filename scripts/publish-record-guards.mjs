// pattern: Functional Core
import { CID } from 'multiformats/cid';

export function validateExpectedRecordCid(expectedRecordCid) {
  if (expectedRecordCid === undefined) return;
  try {
    const cid = CID.parse(expectedRecordCid);
    if (cid.version !== 1 || cid.code !== 0x71 || cid.multihash.code !== 0x12 || cid.multihash.size !== 32 || cid.toString() !== expectedRecordCid) throw new Error();
  } catch {
    throw new Error('required: --expected-record-cid must be a canonical DAG-CBOR SHA-256 record CID');
  }
}

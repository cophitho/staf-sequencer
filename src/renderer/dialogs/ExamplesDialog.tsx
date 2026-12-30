// Help > Find Examples...: browse and open shipped example sequences (Sequential, Parallel, simulated instruments).
import { useEffect, useState } from 'react';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button } from './ui';

interface ExampleInfo { file: string; name: string }

const EXAMPLE_META: Record<string, { badge: string; desc: string }> = {
  'Sequential_Model_Demo.seq': {
    badge: 'Sequential Model',
    desc: 'Modular 4-stage demo (Power Rail, ADC Calibration loop, Comms Loopback, Final Verdict) with FileLoad/PreMain/PostMain callbacks. Runs on SequentialModel.seq with simulated values.',
  },
  'Parallel_Model_Demo.seq': {
    badge: 'Parallel Model (2 Sockets)',
    desc: 'Multi-socket parallel demo using ModelOptions callback (NumTestSockets = 2), per-socket Setup/Main/Cleanup, voltage sweep loops, and RunState.TestSockets.MyIndex isolation.',
  },
  'Batch_Model_Demo.seq': {
    badge: 'Batch Model (2 Sockets)',
    desc: 'Synchronized multi-socket batch test demo using ModelOptions (NumTestSockets = 2), PreBatchLoop/PostBatchLoop callbacks, and 3 modular batch stages.',
  },
  'Result_Processing_Demo.seq': {
    badge: 'Result Processing',
    desc: 'Rich Numeric/String/Pass-Fail/For-loop demo with Engine & Model callbacks designed to pair with Report/Database plug-ins or Custom_Result_Plugin_Demo.seq.',
  },
  'Custom_Result_Plugin_Demo.seq': {
    badge: 'Custom Plug-In (.seq)',
    desc: 'Working custom Result Processing plug-in implementing Model Plugin - Begin / UUT Start / OnTheFly Step Results / UUT Done / Post UUT / End hooks.',
  },
  'Custom_ProcessModel_Demo.seq': {
    badge: 'Custom Process Model',
    desc: 'Custom process model defining Execution Entry Points ("Burn-In Qualification", "Calibration Pass", "Single Pass") and Configuration Entry Point ("Configure Burn-In Limits").',
  },
  'Custom_Model_Client_Demo.seq': {
    badge: 'Custom Model Client',
    desc: 'Client sequence bound to Custom_ProcessModel_Demo.seq overriding PreBurnIn/PostBurnIn callbacks. Run via Execute > Burn-In Qualification!',
  },
  'PowerBoard_Test.seq': {
    badge: 'Simulated Instruments',
    desc: 'Board bring-up test using SIM::PSU and SIM::DMM: power on, rail checks, subsequence call, instrument error checks, and power off. Input Current fails on purpose (no load).',
  },
  'LDO_Characterization.seq': {
    badge: 'Simulated Instruments',
    desc: 'Nested For loops sweeping Vin and load current with a MeasureVout sequence call and limit tests for quiescent current, Vout, line, and load regulation.',
  },
  'Automotive_CAN_UDS_XCP_Demo.seq': {
    badge: 'CAN / UDS / XCP',
    desc: 'Native automotive bus demo: CAN Init/TX/RX, ISO 14229 UDS session switch, VIN read (0x22), SecurityAccess (0x27), DID write (0x2E), DTC clear/read, and ASAM MCD-1 XCP connect/measure/calibrate on SIM::CAN0.',
  },
  'NI_XNET_CAN_UDS_XCP_Example.seq': {
    badge: 'NI-XNET',
    desc: 'Native NI-XNET CAN / CAN-FD, ISO-TP UDS, and XCP example targeting NIXNET::CAN1 (nixnet.dll). Switch Interface to SIM::CAN0 to dry-run offline.',
  },
  'Peak_PCAN_CAN_UDS_Example.seq': {
    badge: 'PEAK PCAN',
    desc: 'Native PEAK-System PCAN-Basic CAN, ISO-TP UDS, and XCP example targeting PCAN::USBBUS1 (PCANBasic.dll). Switch Interface to SIM::CAN0 to dry-run offline.',
  },
  'Vector_XL_CAN_UDS_Example.seq': {
    badge: 'Vector XL',
    desc: 'Native Vector XL CAN, ISO-TP UDS, and XCP example targeting VectorXL::0 (vxlapi64.dll). Switch Interface to SIM::CAN0 to dry-run offline.',
  },
  'ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq': {
    badge: 'ComLIB .NET',
    desc: '.NET adapter template using ComLIB.dll with DeviceType.NiXnet (6), DeviceType.Peak (2), or DeviceType.VectorXL (1) for CAN, ISO-TP/J1939 TP, UDS, and PDX workflows.',
  },
};

function ExamplesBody({ close }: { close(): void }) {
  const [items, setItems] = useState<ExampleInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void window.sq?.doc?.examples?.()
      .then((list) => { if (alive) { setItems(list); setLoading(false); } })
      .catch((e: unknown) => { if (alive) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); } });
    return () => { alive = false; };
  }, []);

  const open = async (file: string) => {
    setOpening(file);
    setError(null);
    try {
      const r = await window.sq.doc.openExample(file);
      if (r && 'error' in r) { setError(r.error); setOpening(null); return; }
      notify(`Opened example: ${file}`);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOpening(null);
    }
  };

  return (
    <DialogFrame
      title="Example Sequences"
      subtitle="Open a ready-to-run sequence. Examples run simulated checks without bench hardware and copy to Documents/STAF Sequencer/Examples."
      icon="sequenceFile"
      wide
      onCancel={close}
      testId="examples-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}
      {loading ? (
        <div className="sqe-empty">Loading examples...</div>
      ) : !items.length ? (
        <div className="sqe-empty">No example sequences were found in this installation.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((it) => {
            const meta = EXAMPLE_META[it.file];
            return (
              <div
                key={it.file}
                className="sqe-group-box"
                style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
                data-testid={`example-row-${it.file}`}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="sqe-inline">
                    <b>{it.name}</b>
                    {meta ? <span className="sq-kind-badge is-ep" style={{ marginLeft: 0 }}>{meta.badge}</span> : null}
                  </div>
                  <div className="sqe-muted">{meta?.desc ?? it.file}</div>
                </div>
                <Button primary disabled={opening !== null} onClick={() => void open(it.file)}>
                  {opening === it.file ? 'Opening...' : 'Open'}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </DialogFrame>
  );
}

export function openExamplesDialog(): Promise<void> {
  return openDialog<void>((api) => <ExamplesBody close={() => api.close()} />).then(() => undefined);
}

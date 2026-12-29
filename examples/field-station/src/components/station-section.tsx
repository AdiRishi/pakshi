const ground =
  "M0 372C90 378 170 374 250 352C330 334 420 326 500 318L596 300H1190C1240 296 1270 250 1320 226C1360 206 1400 196 1440 190";

/** The bunks of the chart, seen from the side. */
function Bunk({ x }: { x: number }) {
  return (
    <path
      d={`M${x} 292V204M${x + 44} 292V204M${x} 226h44v10h-44zM${x} 264h44v10h-44zM${x + 4} 226v-5h11v5M${x + 4} 264v-5h11v5`}
    />
  );
}

function Pine({ x, y, size }: { x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <path d="M0 0C-2-30 3-52 0-84M-1-46L-17-60M1-58L16-70" />
      <path
        className="sheet-fill"
        d="M-34-60C-38-70-26-76-18-72C-12-80-2-76-4-66C-10-58-26-56-34-60ZM6-68C4-78 14-84 22-78C32-80 36-70 28-66C20-62 10-62 6-68ZM-18-84C-22-96-8-104 0-98C10-106 22-96 16-86C8-78-10-78-18-84Z"
      />
    </g>
  );
}

function Level({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <g>
      <path d={`M${x} ${y}l-8-12h16zM${x - 8} ${y - 12}h74`} />
      <text x={x + 14} y={y - 19}>
        {children}
      </text>
    </g>
  );
}

const rooms = [
  { name: "Six bunks", from: 650, to: 818 },
  { name: "Kitchen", from: 818, to: 938 },
  { name: "Field lab", from: 938, to: 1050 },
];

export function StationSection() {
  return (
    <svg
      className="section-drawing"
      viewBox="0 44 1440 352"
      role="img"
      aria-label="A cross-section of the station on its hillside above the loch. The bunkroom, kitchen and field lab sit in one row under a pitched roof."
    >
      <defs>
        <pattern id="earth" width="9" height="9" patternUnits="userSpaceOnUse">
          <path d="M-2 11L11-2" className="stroke-line" strokeWidth="1" />
        </pattern>
      </defs>

      <path d={ground} transform="translate(0 10)" stroke="url(#earth)" strokeWidth="20" />
      <path className="stroke-line" d="M0 346H268M24 353h70M130 353h46M60 360h52" />
      <path className="ground stroke-chalk" d={ground} pathLength="1" strokeWidth="3" />

      <g className="stroke-line" strokeWidth="1.5">
        <Pine x={1234} y={285} size={1.1} />
        <Pine x={1278} y={254} size={0.75} />
        <Pine x={1408} y={193} size={0.65} />
        <g className="sheet-fill">
          <ellipse cx="1328" cy="213" rx="21" ry="7" transform="rotate(-20 1328 213)" />
          <ellipse cx="1326" cy="201" rx="16" ry="6.5" transform="rotate(-6 1326 201)" />
          <ellipse cx="1329" cy="189.5" rx="12" ry="5.5" transform="rotate(5 1329 189.5)" />
          <ellipse cx="1327" cy="180" rx="8" ry="4.5" />
          <ellipse cx="1328" cy="172.5" rx="4.5" ry="3.5" />
        </g>
        {/* The weather screen and the rain gauge */}
        <path d="M548 308V262M578 303V262M544 262h38v-32h-38zM540 230l23-9 23 9M544 238h38M544 246h38M544 254h38" />
        <path d="M614 300v-20M607 280h14l-2-12h-10z" />
        {/* The wind mast */}
        <path d="M1092 300V108M1074 108h36M1074 102a6 6 0 0 0 0 12zM1110 102a6 6 0 0 1 0 12zM1078 126h26M1104 126l9-7v14zM1078 126l7-4v8z" />
      </g>

      <g className="stroke-line" strokeWidth="1.5">
        <Bunk x={659} />
        <Bunk x={712} />
        <Bunk x={765} />
        {/* The stove, its pipe and the table */}
        <path d="M896 292v-6h34v6M896 286v-34h34v34zM903 260h20v14h-20zM913 252V84M907 84h12l-2-6h-8z" />
        <path d="M828 254h54M834 254v38M876 254v38M841 254v-10h8v10M858 254v-7h10v7" />
        {/* The lab bench */}
        <path d="M950 244h88M955 244v48M1033 244v48M950 268h83" />
        <path d="M966 244h20M981 244c7-9 4-19-5-22M969 214l8 17M967 235h13M1004 244v-16h8v16M1018 244v-11h9v11" />
        <path d="M956 204h76M962 204v-10h7v10M975 204v-14h7v14M989 204v-9h7v9M1010 204v-12h12v12" />
      </g>

      {/* What the section cuts through */}
      <g className="stroke-chalk" strokeWidth="6" strokeLinejoin="round">
        <path d="M650 300V178M1050 300V178M640 296H1060" />
        <path d="M622 192L850 84L1078 192" />
      </g>
      <path className="stroke-chalk" strokeWidth="2.5" d="M650 180H1050M818 180V292M938 180V292" />
      <path
        className="stroke-line"
        d="M734 180L850 88L966 180M850 88V180M792 180l58-46 58 46"
        strokeWidth="1.5"
      />

      <g className="stroke-line" strokeWidth="1.5">
        <Level x={120} y={346}>
          388 m
        </Level>
        <Level x={1134} y={300}>
          412 m
        </Level>
        <path d="M650 326v26M818 326v26M938 326v26M1050 326v26M644 342H1056" />
        <path d="M645 347l10-10M813 347l10-10M933 347l10-10M1045 347l10-10" strokeWidth="2.5" />
        {rooms.map(({ name, from, to }) => (
          <text key={name} x={(from + to) / 2} y={372} textAnchor="middle">
            {name}
          </text>
        ))}
      </g>
    </svg>
  );
}

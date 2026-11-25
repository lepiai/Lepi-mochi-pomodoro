export function MochiPet() {
  return (
    <svg className="pet-svg" viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <radialGradient id="bodyGrad" cx="50%" cy="30%" r="78%">
          <stop offset="0%" stopColor="#fffef9" />
          <stop offset="58%" stopColor="#fff4df" />
          <stop offset="100%" stopColor="#ffe4c3" />
        </radialGradient>
        <linearGradient id="earGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffd9b6" />
          <stop offset="100%" stopColor="#ffc39b" />
        </linearGradient>
        <radialGradient id="eyeGrad" cx="40%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#6b535d" />
          <stop offset="100%" stopColor="#2c2027" />
        </radialGradient>
        <linearGradient id="tomatoGrad" x1="0" y1="0" x2="0.6" y2="1">
          <stop offset="0%" stopColor="#ff9a86" />
          <stop offset="100%" stopColor="#df513f" />
        </linearGradient>
      </defs>

      <ellipse className="ground-shadow" cx="120" cy="229" rx="62" ry="9" fill="#c69c7f" opacity="0.22" />

      <g className="tail">
        <path d="M176 206 C206 210 222 192 219 166" stroke="#e8bd97" strokeWidth="16" fill="none" strokeLinecap="round" />
        <path d="M176 206 C206 210 222 192 219 166" stroke="#ffeccf" strokeWidth="11" fill="none" strokeLinecap="round" />
      </g>

      <g className="pet-body">
        <g className="ears">
          <path d="M70 100 C60 66 64 40 82 44 C94 47 104 64 108 88 Z" fill="url(#earGrad)" stroke="#e0a576" strokeWidth="1.4" />
          <path d="M78 92 C73 72 76 58 86 60 C94 66 98 76 100 90 Z" fill="#ffc9c2" opacity="0.9" />
          <path d="M170 100 C180 66 176 40 158 44 C146 47 136 64 132 88 Z" fill="url(#earGrad)" stroke="#e0a576" strokeWidth="1.4" />
          <path d="M162 92 C167 72 164 58 154 60 C146 66 142 76 140 90 Z" fill="#ffc9c2" opacity="0.9" />
        </g>

        <path
          className="body"
          d="M120 54 C168 54 196 92 197 143 C198 196 168 224 120 224 C72 224 42 196 41 143 C40 92 72 54 120 54 Z"
          fill="url(#bodyGrad)"
          stroke="#e9c39c"
          strokeWidth="1.5"
        />

        <g className="stretch-arms">
          <path d="M54 164 C39 142 40 118 56 106" stroke="#e8bd97" strokeWidth="15" fill="none" strokeLinecap="round" />
          <path d="M54 164 C39 142 40 118 56 106" stroke="#fff0d8" strokeWidth="10" fill="none" strokeLinecap="round" />
          <path d="M186 164 C201 142 200 118 184 106" stroke="#e8bd97" strokeWidth="15" fill="none" strokeLinecap="round" />
          <path d="M186 164 C201 142 200 118 184 106" stroke="#fff0d8" strokeWidth="10" fill="none" strokeLinecap="round" />
        </g>

        <g className="face">
          <g className="eye">
            <ellipse cx="92" cy="148" rx="10.5" ry="12.5" fill="url(#eyeGrad)" />
            <circle cx="88.5" cy="143.5" r="3.4" fill="#ffffff" opacity="0.94" />
            <circle cx="95.5" cy="153" r="1.7" fill="#ffffff" opacity="0.62" />
          </g>
          <g className="eye">
            <ellipse cx="148" cy="148" rx="10.5" ry="12.5" fill="url(#eyeGrad)" />
            <circle cx="144.5" cy="143.5" r="3.4" fill="#ffffff" opacity="0.94" />
            <circle cx="151.5" cy="153" r="1.7" fill="#ffffff" opacity="0.62" />
          </g>
          <ellipse className="blush" cx="76" cy="170" rx="12" ry="6.6" fill="#ff9f9a" opacity="0.5" />
          <ellipse className="blush" cx="164" cy="170" rx="12" ry="6.6" fill="#ff9f9a" opacity="0.5" />
          <path className="mouth" d="M112 174 Q116 181 120 176 Q124 181 128 174" fill="none" stroke="#a9745f" strokeWidth="2" strokeLinecap="round" />
          <path className="whisker" d="M63 159 Q50 155 44 159" fill="none" stroke="#b98a6d" strokeWidth="1.6" opacity="0.28" />
          <path className="whisker" d="M63 169 Q49 172 44 178" fill="none" stroke="#b98a6d" strokeWidth="1.6" opacity="0.28" />
          <path className="whisker" d="M177 159 Q190 155 196 159" fill="none" stroke="#b98a6d" strokeWidth="1.6" opacity="0.28" />
          <path className="whisker" d="M177 169 Q191 172 196 178" fill="none" stroke="#b98a6d" strokeWidth="1.6" opacity="0.28" />
        </g>

        <g className="focus-prop">
          <path d="M62 112 Q120 94 178 112" fill="none" stroke="#ef6f63" strokeWidth="7" strokeLinecap="round" opacity="0.92" />
          <ellipse cx="120" cy="203" rx="16" ry="15" fill="url(#tomatoGrad)" />
          <path d="M120 190 Q112 183 118 179 Q122 186 126 180 Q131 173 137 178 Q132 187 128 191 Z" fill="#7cb56f" />
          <ellipse cx="114" cy="199" rx="4.6" ry="3.2" fill="#fff" opacity="0.45" />
        </g>

        <g className="paws">
          <ellipse cx="99" cy="214" rx="19" ry="10.5" fill="#fff8ea" stroke="#eac59f" strokeWidth="1" />
          <ellipse cx="141" cy="214" rx="19" ry="10.5" fill="#fff8ea" stroke="#eac59f" strokeWidth="1" />
          <path d="M93 215 q2 -4 4 0 M99 216 q2 -4 4 0 M105 215 q2 -4 4 0" stroke="#e7bd94" strokeWidth="1" fill="none" opacity="0.7" />
          <path d="M135 215 q2 -4 4 0 M141 216 q2 -4 4 0 M147 215 q2 -4 4 0" stroke="#e7bd94" strokeWidth="1" fill="none" opacity="0.7" />
        </g>
      </g>

      <g className="sleep-prop">
        <text x="196" y="96" fontFamily="Georgia, serif" fontSize="17" fill="#4cb3a2" opacity="0.9">z</text>
        <text x="207" y="80" fontFamily="Georgia, serif" fontSize="13" fill="#4cb3a2" opacity="0.75">z</text>
        <text x="214" y="66" fontFamily="Georgia, serif" fontSize="10" fill="#4cb3a2" opacity="0.6">z</text>
      </g>

      <g className="celebrate-prop">
        <path d="M184 84 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" fill="#f4b860" />
        <path d="M58 110 l2.4 5.6 5.6 2.4 -5.6 2.4 -2.4 5.6 -2.4 -5.6 -5.6 -2.4 5.6 -2.4 z" fill="#ef6f63" />
        <path d="M196 138 l2 4.6 4.6 2 -4.6 2 -2 4.6 -2 -4.6 -4.6 -2 4.6 -2 z" fill="#9d8cd6" />
        <circle cx="48" cy="88" r="3.4" fill="#f4b860" />
        <circle cx="176" cy="60" r="2.6" fill="#7cc4b5" />
      </g>

      <g className="pat-prop">
        <path d="M196 118 c0 -5 -7 -8 -9 -3 c-2 -5 -9 -2 -9 3 c0 6 9 10 9 10 s9 -4 9 -10 z" fill="#ff8f92" opacity="0.9" />
        <path d="M52 128 c0 -4 -6 -6 -7 -2 c-2 -4 -8 -2 -8 2 c0 5 8 8 8 8 s7 -3 7 -8 z" fill="#ff9f9a" opacity="0.75" />
        <path d="M172 154 c0 -3 -4 -4 -5 -1 c-1 -3 -5 -1 -5 1 c0 3 5 5 5 5 s5 -2 5 -5 z" fill="#ffb3ac" opacity="0.8" />
      </g>
    </svg>
  );
}

import type { ReactNode } from 'react';
import { SEASONS } from '../game/data';
import { TRAITS } from '../game/traits';
import type { Season } from '../game/types';

export interface TileDef {
  name: string;
  season: string;
  pos: string;
  ovr: number;
  club: string;
  nation: string;
  traits: string[];
  height?: number;
}

interface Props {
  def: TileDef;
  enh?: number;
  level?: number;
  totalOvr?: number;
  contract?: number;
  stamina?: number;
  injury?: number;
  selected?: boolean;
  dim?: boolean;
  compact?: boolean;
  onClick?: () => void;
  footer?: ReactNode;
  corner?: ReactNode;
}

export function PlayerTile({
  def, enh = 0, level = 1, totalOvr, contract, stamina, injury = 0,
  selected, dim, compact, onClick, footer, corner,
}: Props) {
  const seasonMeta = SEASONS[def.season as Season];
  const color = seasonMeta?.color ?? '#8a8f98';
  const ovr = totalOvr ?? def.ovr + (level - 1) + enh;
  const cls = ['tile', compact ? 'tile-compact' : '', selected ? 'tile-selected' : '', dim ? 'tile-dim' : '', onClick ? 'tile-clickable' : '']
    .filter(Boolean).join(' ');
  return (
    <div className={cls} onClick={onClick} role={onClick ? 'button' : undefined}>
      <div className="tile-top" style={{ background: color }}>
        <span className="tile-season">{def.season}</span>
        <span className="tile-pos">{def.pos}</span>
        <span className="tile-ovr">{ovr}</span>
      </div>
      <div className="tile-body">
        <div className="tile-name">{def.name}</div>
        <div className="tile-sub">{def.club} · {def.nation}{def.height ? ` · ${def.height}cm` : ''}</div>
        {def.traits.length > 0 && (
          <div className="tile-traits">
            {def.traits.map(t => (
              <span className="trait-tag" key={t} title={TRAITS[t as keyof typeof TRAITS]?.desc ?? t}>
                {TRAITS[t as keyof typeof TRAITS]?.name ?? t}
              </span>
            ))}
          </div>
        )}
        <div className="tile-meta">
          {level > 1 && <span>Lv.{level}</span>}
          {enh > 0 && <span className="enh-badge">+{enh}</span>}
          {contract !== undefined && (
            <span className={contract <= 0 ? 'bad' : contract <= 10 ? 'warn' : ''}>合同 {contract}</span>
          )}
          {stamina !== undefined && (
            <span className={stamina < 40 ? 'bad' : stamina < 65 ? 'warn' : ''}>体力 {stamina}</span>
          )}
          {injury > 0 && <span className="bad">伤停 {injury}</span>}
        </div>
      </div>
      {corner && <div className="tile-corner">{corner}</div>}
      {footer && <div className="tile-footer">{footer}</div>}
    </div>
  );
}

import { BookOpen, ChevronDown, Download, FileMusic, Music, Pencil } from 'lucide-react';
import { useRef, type Ref } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { Button, type Translate } from './ui';

const skills = [
  {
    id: 'generate-music', icon: FileMusic,
    name: ['多轨写谱', 'Compose a multitrack score'],
    description: ['按曲风和乐器编制创作可编辑曲谱。', 'Create an editable score with your chosen style and instruments.'],
  },
  {
    id: 'edit-score', icon: Pencil,
    name: ['选段改谱', 'Revise a passage'],
    description: ['附加要修改的小节，生成候选后试听。', 'Attach the bars to revise, then listen to the candidate.'],
    requiresScore: true,
  },
  {
    id: 'generate-song', icon: Music,
    name: ['歌词成歌', 'Turn lyrics into a song'],
    description: ['用歌词、曲风和 YuE2-Turbo 生成人声歌曲。', 'Generate vocals from lyrics and a style using YuE2-Turbo.'],
  },
  {
    id: 'export-score', icon: Download,
    name: ['导出当前曲谱', 'Export the current score'],
    description: ['保存 JSON、Guitar Pro、MIDI 或器乐 WAV。', 'Save JSON, Guitar Pro, MIDI, or an instrumental WAV.'],
    requiresScore: true,
  },
] as const;

export type BuiltinSkillId = typeof skills[number]['id'];

interface SkillPickerProps {
  t: Translate;
  hasScore: boolean;
  disabled?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  onSelect(skillId: BuiltinSkillId): void;
}

export function SkillPicker({ t, hasScore, disabled, triggerRef, onSelect }: SkillPickerProps) {
  const selected = useRef(false);

  return <DropdownMenu modal={false} onOpenChange={open => { if (open) selected.current = false; }}>
    <DropdownMenuTrigger asChild>
      <Button ref={triggerRef} tone="ghost" size="sm" disabled={disabled}>
        <BookOpen size={14} aria-hidden="true" />{t('技能', 'Skills')}<ChevronDown size={12} aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-[min(20rem,var(--radix-dropdown-menu-content-available-width))]" onCloseAutoFocus={event => {
      if (selected.current) event.preventDefault();
    }}>
      {skills.map(skill => {
        const name = t(skill.name[0], skill.name[1]);
        const unavailable = 'requiresScore' in skill && !hasScore;
        const description = unavailable
          ? t('需要先有一份已保存的曲谱。', 'A saved score is required.')
          : t(skill.description[0], skill.description[1]);
        return <DropdownMenuItem key={skill.id} className="items-start [&_svg]:mt-0.5" disabled={unavailable} textValue={name} aria-label={name} aria-description={description} onSelect={() => {
          selected.current = true;
          onSelect(skill.id);
        }}>
          <skill.icon aria-hidden="true" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{name}</span>
            <span className="text-[length:var(--om-type-caption)] text-[var(--muted)]">{description}</span>
          </span>
        </DropdownMenuItem>;
      })}
    </DropdownMenuContent>
  </DropdownMenu>;
}

import { CELL_OPTIONS } from '@/lib/idis';

const selectClass = 'bg-[#1e1f23] border border-[#3a3b42] rounded-lg px-3 py-2 text-sm text-[#e4e4e7] disabled:opacity-50';
const complexities = [1, 2, 3, 5, 8, 13];

export default function TaskModalChips({ form, set, members, sprints, projects, readOnly }) {
  const toggleOwner = (id) => {
    const owners = Array.isArray(form.owners) ? form.owners : [];
    set('owners', owners.includes(id) ? owners.filter((owner) => owner !== id) : [...owners, id]);
  };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      <select value={form.sprint_id || ''} onChange={(event) => set('sprint_id', event.target.value)} disabled={readOnly} className={selectClass}>
        <option value="">Sem sprint</option>{sprints.map((sprint) => <option key={sprint.id} value={sprint.id}>{sprint.name}</option>)}
      </select>
      <select value={form.project || ''} onChange={(event) => set('project', event.target.value)} disabled={readOnly} className={selectClass}>
        <option value="">Projeto</option>{projects.map((project) => <option key={project.id} value={project.name}>{project.name}</option>)}
      </select>
      <select value={form.cell || ''} onChange={(event) => set('cell', event.target.value)} disabled={readOnly} className={selectClass}>
        <option value="">Célula</option>{CELL_OPTIONS.map((cell) => <option key={cell.value} value={cell.value}>{cell.label}</option>)}
      </select>
      <select value={form.priority || 'media'} onChange={(event) => set('priority', event.target.value)} disabled={readOnly} className={selectClass}>
        <option value="alta">Alta</option><option value="media">Média</option><option value="baixa">Baixa</option>
      </select>
      <select value={form.type || 'planejada'} onChange={(event) => set('type', event.target.value)} disabled={readOnly} className={selectClass}>
        <option value="planejada">Planejada</option><option value="nao_planejada">Não planejada</option>
      </select>
      <select value={form.complexity || 1} onChange={(event) => set('complexity', Number(event.target.value))} disabled={readOnly} className={selectClass}>
        {complexities.map((value) => <option key={value} value={value}>Complexidade {value}</option>)}
      </select>
      <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-2">
        {members.map((member) => {
          const selected = (form.owners || []).includes(member.id);
          return <button type="button" key={member.id} disabled={readOnly} onClick={() => toggleOwner(member.id)} className={`px-2.5 py-1 rounded-full text-xs border ${selected ? 'bg-[#4A7BC7] border-[#4A7BC7] text-white' : 'border-[#3a3b42] text-[#a1a1aa]'}`}>{member.full_name || member.email}</button>;
        })}
      </div>
    </div>
  );
}

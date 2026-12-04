import { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Pencil, Plus, Power, Trash2, UserPlus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useList, useRemove, useSave } from '@/lib/crud'
import { errMsg } from '@/lib/utils'
import type { Teacher } from '@/lib/types'
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pager, SearchInput, Skeleton, TableWrap, Td, Th, useToast, usePaged } from '@/components/ui'

const schema = z.object({
  full_name: z.string().trim().min(3, 'Nama minimal 3 karakter').max(100),
  nip: z.string().trim().max(30).optional(),
  phone: z.string().trim().max(20).optional(),
  is_active: z.boolean(),
})
type Form = z.input<typeof schema>

const accSchema = z.object({
  email: z.string().trim().email('Email tidak valid').optional().or(z.literal('')),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter'),
})
type AccForm = z.infer<typeof accSchema>

export default function GuruPage() {
  const toast = useToast()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useList<Teacher>('teachers', '*', { column: 'full_name' })
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Teacher | 'new' | null>(null)
  const [del, setDel] = useState<Teacher | null>(null)
  const [acc, setAcc] = useState<Teacher | null>(null)

  const rows = useMemo(() => (data ?? []).filter((t) => `${t.full_name} ${t.nip ?? ''} ${t.email ?? ''}`.toLowerCase().includes(q.toLowerCase())), [data, q])
  const pg = usePaged(rows, 10)

  const form = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { full_name: '', nip: '', phone: '', is_active: true } })
  const accForm = useForm<AccForm>({ resolver: zodResolver(accSchema), defaultValues: { email: '', password: '' } })

  const save = useSave('teachers', () => { toast.success('Data guru disimpan'); setEditing(null) }, toast.error)
  const remove = useRemove('teachers', () => { toast.success('Data guru dihapus'); setDel(null) }, (m) => { toast.error(m); setDel(null) })

  const [manual, setManual] = useState(false)

  const fn = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const { data, error } = await supabase.functions.invoke('admin-users', { body })
      if (error) {
        // Function belum di-deploy / tidak terjangkau → minta pengguna memakai jalur manual
        const ctx = (error as { context?: Response }).context
        const status = ctx && typeof ctx.status === 'number' ? ctx.status : 0
        if (error.name === 'FunctionsFetchError' || /failed to send a request|failed to fetch/i.test(error.message) || status === 404) throw new Error('EDGE_UNAVAILABLE')
        if (ctx && typeof ctx.json === 'function') { try { const j = await ctx.json(); if (j?.error) throw new Error(j.error) } catch (e) { if (e instanceof Error && e.message) throw e } }
        throw error
      }
      if (data?.error) throw new Error(data.error)
    },
    onSuccess: () => { void qc.invalidateQueries() },
    onError: (e) => {
      if (e instanceof Error && e.message === 'EDGE_UNAVAILABLE') { setManual(true); return }
      toast.error(errMsg(e))
    },
  })

  // Aktif/nonaktif langsung ke database (tidak memerlukan Edge Function)
  const toggle = useMutation({
    mutationFn: async (t: Teacher) => {
      const next = !t.is_active
      const a = await supabase.from('teachers').update({ is_active: next }).eq('id', t.id)
      if (a.error) throw a.error
      if (t.user_id) {
        const b = await supabase.from('profiles').update({ is_active: next }).eq('id', t.user_id)
        if (b.error) throw b.error
      }
      return next
    },
    onSuccess: (next) => { toast.success(next ? 'Guru diaktifkan' : 'Guru dinonaktifkan'); void qc.invalidateQueries() },
    onError: (e) => toast.error(errMsg(e)),
  })

  // Jalur manual: akun dibuat di Supabase Dashboard, lalu dihubungkan ke data guru
  const link = useMutation({
    mutationFn: async ({ teacherId, email }: { teacherId: string; email: string }) => {
      const { error } = await supabase.rpc('link_teacher_account', { p_teacher_id: teacherId, p_email: email })
      if (error) throw error
    },
    onSuccess: () => { toast.success('Akun guru terhubung dan diaktifkan'); setAcc(null); setManual(false); void qc.invalidateQueries() },
    onError: (e) => {
      const m = errMsg(e)
      toast.error(/link_teacher_account|schema cache|could not find the function/i.test(m) ? 'Fungsi penghubung belum dipasang. Jalankan file SQL 005_link_teacher.sql di Supabase SQL Editor.' : m)
    },
  })

  const openEdit = (t: Teacher | 'new') => {
    form.reset(t === 'new' ? { full_name: '', nip: '', phone: '', is_active: true } : { full_name: t.full_name, nip: t.nip ?? '', phone: t.phone ?? '', is_active: t.is_active })
    setEditing(t)
  }
  const onSubmit = (v: Form) => {
    const p = schema.parse(v)
    save.mutate({ full_name: p.full_name, nip: p.nip || null, phone: p.phone || null, is_active: p.is_active, ...(editing && editing !== 'new' ? { id: editing.id } : {}) })
  }
  const openAcc = (t: Teacher) => { accForm.reset({ email: t.email ?? '', password: '' }); setManual(false); setAcc(t) }
  const onAcc = (v: AccForm) => {
    if (!acc) return
    if (!acc.user_id && !v.email) { accForm.setError('email', { message: 'Email wajib diisi' }); return }
    fn.mutate(
      acc.user_id ? { action: 'reset_password', teacher_id: acc.id, password: v.password } : { action: 'create_account', teacher_id: acc.id, email: v.email, password: v.password },
      { onSuccess: () => { toast.success(acc.user_id ? 'Kata sandi diubah' : 'Akun guru dibuat'); setAcc(null) } },
    )
  }

  return (
    <>
      <PageHeader title="Data Guru" subtitle="Kelola guru dan akun login mereka." actions={<Button onClick={() => openEdit('new')}><Plus className="h-4 w-4" />Tambah Guru</Button>} />
      <Card>
        <div className="p-4"><SearchInput value={q} onChange={setQ} placeholder="Cari nama, NIP, atau email…" className="max-w-sm" /></div>
        {isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> :
          error ? <ErrorState error={error} onRetry={() => void refetch()} /> :
          rows.length === 0 ? <EmptyState title={q ? 'Tidak ada hasil' : 'Belum ada data guru'} text={q ? 'Coba kata kunci lain.' : 'Tambahkan guru, lalu buatkan akun login agar dapat membuat jadwal dan scan LJK.'} /> : (
            <>
              <TableWrap>
                <thead><tr><Th>Nama</Th><Th>NIP</Th><Th>Akun login</Th><Th>Status</Th><Th className="text-right">Aksi</Th></tr></thead>
                <tbody>
                  {pg.slice.map((t) => (
                    <tr key={t.id} className="hover:bg-canvas/50">
                      <Td><p className="font-semibold">{t.full_name}</p>{t.phone && <p className="text-xs text-ink-900/55">{t.phone}</p>}</Td>
                      <Td>{t.nip ?? '–'}</Td>
                      <Td>{t.user_id ? <><Badge tone="indigo">Ada akun</Badge><p className="mt-1 text-xs text-ink-900/55">{t.email}</p></> : <Badge>Belum ada</Badge>}</Td>
                      <Td><Badge tone={t.is_active ? 'green' : 'gray'}>{t.is_active ? 'Aktif' : 'Nonaktif'}</Badge></Td>
                      <Td className="whitespace-nowrap text-right">
                        <Button variant="ghost" size="icon" aria-label={t.user_id ? `Reset kata sandi ${t.full_name}` : `Buat akun ${t.full_name}`} title={t.user_id ? 'Reset kata sandi' : 'Buat akun login'} onClick={() => openAcc(t)}>{t.user_id ? <KeyRound className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}</Button>
                        <Button variant="ghost" size="icon" aria-label={t.is_active ? `Nonaktifkan ${t.full_name}` : `Aktifkan ${t.full_name}`} title={t.is_active ? 'Nonaktifkan' : 'Aktifkan'} disabled={toggle.isPending} onClick={() => toggle.mutate(t)}><Power className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Ubah ${t.full_name}`} onClick={() => openEdit(t)}><Pencil className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" aria-label={`Hapus ${t.full_name}`} onClick={() => setDel(t)}><Trash2 className="h-4 w-4 text-rose" /></Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
              <Pager {...pg} />
            </>
          )}
      </Card>

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Tambah Guru' : 'Ubah Data Guru'}
        footer={<><Button variant="outline" onClick={() => setEditing(null)}>Batal</Button><Button loading={save.isPending} onClick={() => void form.handleSubmit(onSubmit)()}>Simpan</Button></>}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void form.handleSubmit(onSubmit)() }} noValidate>
          <Field label="Nama lengkap" error={form.formState.errors.full_name?.message}><Input {...form.register('full_name')} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="NIP (opsional)" error={form.formState.errors.nip?.message}><Input {...form.register('nip')} /></Field>
            <Field label="No. HP (opsional)" error={form.formState.errors.phone?.message}><Input inputMode="tel" {...form.register('phone')} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-primary" {...form.register('is_active')} />Aktif</label>
        </form>
      </Modal>

      <Modal open={!!acc} onClose={() => { setAcc(null); setManual(false) }} title={acc?.user_id ? 'Reset Kata Sandi' : 'Buat Akun Login Guru'} size="sm"
        footer={<>
          <Button variant="outline" onClick={() => { setAcc(null); setManual(false) }}>Batal</Button>
          {manual && !acc?.user_id
            ? <Button loading={link.isPending} onClick={() => {
                const email = accForm.getValues('email').trim()
                if (!/^\S+@\S+\.\S+$/.test(email)) { accForm.setError('email', { message: 'Isi email akun yang sudah dibuat di Supabase' }); return }
                if (acc) link.mutate({ teacherId: acc.id, email })
              }}>Hubungkan akun</Button>
            : manual ? null
            : <Button loading={fn.isPending} onClick={() => void accForm.handleSubmit(onAcc)()}>{acc?.user_id ? 'Simpan' : 'Buat akun'}</Button>}
        </>}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void accForm.handleSubmit(onAcc)() }} noValidate>
          <p className="text-sm text-ink-900/70">{acc?.full_name}</p>
          {manual && (
            <div role="alert" className="rounded-xl bg-sun-soft px-3 py-3 text-xs leading-relaxed text-sun-ink">
              <p className="mb-1 font-bold">Fungsi pembuat akun (Edge Function) belum aktif.</p>
              {acc?.user_id
                ? <p>Reset kata sandi lewat Supabase: <b>Authentication → Users</b> → titik tiga di baris akun → <b>Reset password</b>. Atau deploy Edge Function <code>admin-users</code> agar tombol ini berfungsi.</p>
                : <ol className="list-decimal space-y-1 pl-4"><li>Buka Supabase → <b>Authentication → Users → Add user → Create new user</b>, isi email dan kata sandi, centang <b>Auto Confirm User</b>.</li><li>Kembali ke sini, isi email yang sama, lalu klik <b>Hubungkan akun</b>.</li></ol>}
            </div>
          )}
          {!acc?.user_id && <Field label="Email login" error={accForm.formState.errors.email?.message}><Input type="email" autoComplete="off" {...accForm.register('email')} /></Field>}
          {!manual && (
            <Field label={acc?.user_id ? 'Kata sandi baru' : 'Kata sandi awal'} error={accForm.formState.errors.password?.message} hint="Minimal 8 karakter. Sampaikan ke guru secara langsung.">
              <Input type="password" autoComplete="new-password" {...accForm.register('password')} />
            </Field>
          )}
        </form>
      </Modal>

      <ConfirmDialog open={!!del} title="Hapus data guru?" text={`“${del?.full_name}” akan dihapus. Akun login (jika ada) tidak ikut terhapus; nonaktifkan guru bila hanya ingin mencabut akses. Ujian milik guru ini menjadi tanpa pengampu.`} loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)} onClose={() => setDel(null)} />
    </>
  )
}

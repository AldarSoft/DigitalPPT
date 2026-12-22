import { useInvoiceExpired } from '../../../lib/useInvoiceExpired'
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BadgeCheck, Ban, ChevronDown, ChevronUp, Clock3, CreditCard, Download, FilePenLine, FileText, MessageSquare, Search, Send, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '../../../contexts/AuthContext'
import { api, ApiError, unwrap } from '../../../lib/api'
import { StatusTimeline } from '../../../components/StatusTimeline'
import { ProductThumbnail } from '../../../components/ProductThumbnail'
import { Pagination } from '../../../components/Pagination'
import { tw } from '../../../lib/tailwind-styles'
import { quoteStatusKey, quoteStatusLabel } from '../../../lib/status-labels'
import type { QuoteRequest } from '../../../types'
import { AdminErrorState } from '../components/AdminErrorState'
import { AdminSelect } from '../components/AdminSelect'
import { Metric } from '../components/Metric'
import { exportAdminReport } from '../utils/exportAdminReport'

const PAGE_SIZE = 10

const QUOTE_STEPS = [
  { value: 'new', label: 'Pending review' },
  { value: 'reviewing', label: 'In review' },
  { value: 'quote_approved', label: 'Quote approved' },
  { value: 'invoice_sent', label: 'Invoice sent' },
  { value: 'awaiting_payment', label: 'Awaiting payment' },
  { value: 'payment_confirmed', label: 'Payment confirmed' },
] as const

export function AdminQuotesPage() {
  const { user } = useAuth()
  const isAdminEmail = (value: string) => Boolean(user?.email && value.trim().toLowerCase() === user.email.toLowerCase())
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const status = searchParams.get('status') ?? ''
  const [page, setPage] = useState(1)
  const [selectedQuote, setSelectedQuote] = useState<QuoteRequest | null>(null)
  const [confirmingClose, setConfirmingClose] = useState(false)
  const [itemPrices, setItemPrices] = useState<Record<number, string>>({})
  const [quotedShipping, setQuotedShipping] = useState<string | null>(null)
  const [adminMessage, setAdminMessage] = useState<string | null>(null)
  const [requestAdditionalInformation, setRequestAdditionalInformation] = useState(false)
  const [revisingInvoice, setRevisingInvoice] = useState(false)
  const [confirmingBankTransfer, setConfirmingBankTransfer] = useState(false)
  const [confirmedInvoiceMatch, setConfirmedInvoiceMatch] = useState(false)
  const [bankTransactionReference, setBankTransactionReference] = useState('')
  const [bankTransferNote, setBankTransferNote] = useState('')
  const [bankTransferPassword, setBankTransferPassword] = useState('')
  const [rejectingBankTransfer, setRejectingBankTransfer] = useState(false)
  const [rejectedTransactionReference, setRejectedTransactionReference] = useState('')
  const [bankRejectionReason, setBankRejectionReason] = useState('')
  const [bankRejectionPassword, setBankRejectionPassword] = useState('')
  const [confirmedRejection, setConfirmedRejection] = useState(false)
  const [message, setMessage] = useState('')
  const messagesRef = useRef<HTMLDivElement>(null)
  const messageInputRef = useRef<HTMLTextAreaElement>(null)
  const summaryQuery = useQuery({
    queryKey: ['admin-quotes', 'summary'],
    queryFn: () => api.quotes('ordering=-created_at&page_size=100'),
  })
  const quotesQuery = useQuery({
    queryKey: ['admin-quotes', 'list', search, status, page],
    queryFn: () => {
      const query = new URLSearchParams()
      if (search) query.set('search', search)
      if (status) query.set('display_status', status)
      query.set('ordering', '-created_at')
      query.set('page', String(page))
      query.set('page_size', String(PAGE_SIZE))
      return api.quotes(query.toString())
    },
    placeholderData: keepPreviousData,
  })
  const linkedQuoteNumber = searchParams.get('quote')
  const activeQuoteNumber = selectedQuote?.quote_number ?? linkedQuoteNumber
  const linkedQuoteQuery = useQuery({
    queryKey: ['admin-quotes', 'detail', activeQuoteNumber],
    queryFn: () => api.quote(activeQuoteNumber!),
    enabled: Boolean(activeQuoteNumber),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  })
  const allQuotes = summaryQuery.data ? unwrap(summaryQuery.data) : []
  const quotes = quotesQuery.data ? unwrap(quotesQuery.data) : []
  const quoteTotal = quotesQuery.data && !Array.isArray(quotesQuery.data) ? quotesQuery.data.count : quotes.length
  const selected = linkedQuoteQuery.data ?? selectedQuote ?? null
  const expired = useInvoiceExpired(selected?.invoice_expires_at)
  useEffect(() => {
    const messageList = messagesRef.current
    if (messageList) messageList.scrollTop = messageList.scrollHeight
  }, [selected?.messages])
  useEffect(() => {
    const input = messageInputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(Math.max(input.scrollHeight, 80), 240)}px`
  }, [message])
  const applyQuote = (value: QuoteRequest, notice: string) => {
    queryClient.setQueryData(['admin-quotes', 'detail', value.quote_number], value)
    setSelectedQuote(value)
    setItemPrices(Object.fromEntries(value.items.map((item) => [item.id, item.quoted_unit_price ?? item.suggested_unit_price ?? ''])))
    setQuotedShipping(value.quoted_shipping || '0.00')
    setAdminMessage(value.admin_message || '')
    setRequestAdditionalInformation(false)
    setRevisingInvoice(false)
    setConfirmingBankTransfer(false)
    setConfirmedInvoiceMatch(false)
    setBankTransactionReference('')
    setBankTransferNote('')
    setBankTransferPassword('')
    setRejectingBankTransfer(false)
    setRejectedTransactionReference('')
    setBankRejectionReason('')
    setBankRejectionPassword('')
    setConfirmedRejection(false)
    setMessage('')
    setConfirmingClose(false)
    queryClient.invalidateQueries({ queryKey: ['admin-quotes'] })
    queryClient.invalidateQueries({ queryKey: ['admin-orders'] })
    toast.success(notice)
  }
  const mutationError = (error: Error) => toast.error(error instanceof ApiError ? error.message : 'Could not update the quote')
  const update = useMutation({
    mutationFn: ({ quoteNumber, data }: { quoteNumber: string; data: Parameters<typeof api.updateQuote>[1] }) => api.updateQuote(quoteNumber, data),
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500)
      && failureCount < 3,
    retryDelay: (attemptIndex) => 500 * (attemptIndex + 1),
    onSuccess: (value) => applyQuote(value, value.status === 'cancelled' ? 'Quote cancelled' : 'Quote request updated'),
    onError: mutationError,
  })
  const invoice = useMutation({
    mutationFn: () => api.issueQuoteInvoice(selected!.quote_number, {
      items: selected!.items.map((item) => ({ id: item.id, quoted_unit_price: itemPrices[item.id] ?? item.quoted_unit_price ?? item.suggested_unit_price ?? '' })),
      quoted_shipping: quotedShipping ?? selected!.quoted_shipping ?? '0.00',
      admin_message: adminMessage ?? selected!.admin_message ?? '',
    }),
    onSuccess: (value) => applyQuote(value, selected?.invoice_number ? 'Invoice updated and resent.' : 'PDF invoice created and sent to the customer.'),
    onError: mutationError,
  })
  const sendMessage = useMutation({
    mutationFn: () => api.addQuoteMessage(selected!.quote_number, message),
    onSuccess: (value) => applyQuote(value, 'Message sent.'),
    onError: mutationError,
  })
  const confirmBankTransfer = useMutation({
    mutationFn: () => api.confirmBankTransfer(selected!.order_number!, {
      bank_transaction_reference: bankTransactionReference,
      internal_note: bankTransferNote,
      current_password: bankTransferPassword,
      confirmed_invoice_match: confirmedInvoiceMatch,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-quotes'] })
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] })
      queryClient.invalidateQueries({ queryKey: ['payment-attempts'] })
      setConfirmingBankTransfer(false)
      setConfirmedInvoiceMatch(false)
      setBankTransactionReference('')
      setBankTransferNote('')
      setBankTransferPassword('')
      void linkedQuoteQuery.refetch()
      toast.success('Bank transfer confirmed. The order is now moving through fulfillment.')
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not confirm the bank transfer'),
  })
  const rejectBankTransfer = useMutation({
    mutationFn: () => api.rejectBankTransfer(selected!.order_number!, {
      bank_transaction_reference: rejectedTransactionReference,
      reason: bankRejectionReason,
      current_password: bankRejectionPassword,
      confirmed_rejection: confirmedRejection,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-quotes'] })
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] })
      queryClient.invalidateQueries({ queryKey: ['payment-attempts'] })
      setRejectingBankTransfer(false)
      setRejectedTransactionReference('')
      setBankRejectionReason('')
      setBankRejectionPassword('')
      setConfirmedRejection(false)
      void linkedQuoteQuery.refetch()
      toast.success('Bank transfer rejected. The invoice remains unpaid.')
    },
    onError: (error) => toast.error(error instanceof ApiError ? error.message : 'Could not reject the bank transfer'),
  })
  const downloadInvoice = useMutation({
    mutationFn: ({ quoteNumber, invoiceNumber }: { quoteNumber: string; invoiceNumber: string }) =>
      api.downloadQuoteInvoice(quoteNumber, invoiceNumber),
    onError: mutationError,
  })
  if (quotesQuery.isError || summaryQuery.isError) return <AdminErrorState resource="quote requests" />

  const openQuote = (quote: QuoteRequest) => {
    setConfirmingClose(false)
    setItemPrices(Object.fromEntries(quote.items.map((item) => [item.id, item.quoted_unit_price ?? item.suggested_unit_price ?? ''])))
    setQuotedShipping(quote.quoted_shipping || '0.00')
    setAdminMessage(quote.admin_message || '')
    setRequestAdditionalInformation(false)
    setRevisingInvoice(false)
    setConfirmingBankTransfer(false)
    setConfirmedInvoiceMatch(false)
    setBankTransactionReference('')
    setBankTransferNote('')
    setBankTransferPassword('')
    setRejectingBankTransfer(false)
    setRejectedTransactionReference('')
    setBankRejectionReason('')
    setBankRejectionPassword('')
    setConfirmedRejection(false)
    setMessage('')
    setSelectedQuote(quote)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.set('quote', quote.quote_number)
      return next
    }, { replace: true })
  }

  const closeQuote = () => {
    setSelectedQuote(null)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('quote')
      return next
    }, { replace: true })
  }

  const changeStatusFilter = (value: string) => {
    setPage(1)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set('status', value)
      else next.delete('status')
      return next
    }, { replace: true })
  }

  const sendInvoice = () => {
    if (!selected) return
    if (selected.items.some((item) => Number(itemPrices[item.id] ?? item.quoted_unit_price ?? item.suggested_unit_price ?? 0) <= 0)) {
      toast.error('Add a valid unit price for every item')
      return
    }
    invoice.mutate()
  }

  const staffPermissions = user?.staff_permissions ?? []
  const canManageQuotes = staffPermissions.includes('manage_quotes')
  const canConfirmBankPayments = staffPermissions.includes('confirm_bank_payments')
  const invoiceSent = Boolean(selected?.invoiced_at && selected.quoted_total)
  const invoiceEditableStatuses: QuoteRequest['status'][] = ['quote_approved', 'invoice_sent', 'awaiting_payment', 'payment_rejected']
  const canEditInvoice = Boolean(!expired && canManageQuotes && selected && invoiceEditableStatuses.includes(selected.status) && (!selected.order_status || selected.order_status === 'pending'))
  const canSendInvoice = Boolean(canEditInvoice)
  const invoiceFormOpen = Boolean(canEditInvoice && (!invoiceSent || revisingInvoice))
  const awaitingBankReview = Boolean(!expired && selected?.order_number && selected.order_status === 'pending' && ['invoice_sent', 'awaiting_payment', 'payment_rejected'].includes(selected.status))
  const canDiscussQuote = Boolean(selected && ['reviewing', 'quote_approved', 'invoice_sent', 'awaiting_payment', 'payment_rejected'].includes(selected.status))

  return (
    <main className={tw('admin-page')}>
      <div className={tw('admin-title-row')}>
        <div><p className={tw('admin-breadcrumb')}>Workspace / Quotes</p><h1>Quote requests</h1><p>Negotiate requirements, agree pricing and issue customer invoices.</p></div>
        {canManageQuotes ? <button type="button" onClick={() => void exportAdminReport({ kind: 'quotes', rows: quotes })}><Download size={18} />Export</button> : null}
      </div>
      <section className={tw('admin-stats order-stats')}>
        <Metric label="Total requests" value={String(allQuotes.length)} icon={FileText} />
        <Metric label="Needs review" value={String(allQuotes.filter((quote) => quote.status === 'new' || quote.status === 'reviewing').length)} icon={Clock3} />
        <Metric label="Awaiting payment" value={String(allQuotes.filter((quote) => quote.status === 'awaiting_payment' || quote.status === 'invoice_sent').length)} icon={CreditCard} />
        <Metric label="Completed" value={String(allQuotes.filter((quote) => quoteStatusKey(quote.status) === 'completed').length)} icon={BadgeCheck} />
      </section>
      <section className={tw('admin-panel admin-section-gap')}>
        <div className={tw('orders-toolbar')}>
          <h2>Recent requests</h2>
          <div><Search size={18} /><input placeholder="Search quote or customer" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} /></div>
          <AdminSelect aria-label="Filter by quote status" value={status} onChange={(event) => changeStatusFilter(event.target.value)}>
            <option value="">All status</option><option value="pending">Pending review</option><option value="processing">In progress</option><option value="completed">Completed</option>
          </AdminSelect>
        </div>
        <div className={tw('admin-table-wrap')}>
          <table className={tw('admin-table')}>
            <thead><tr><th>Quote ID</th><th>Requester</th><th>Date</th><th>Items</th><th>Linked order</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>{quotes.length ? quotes.map((quote) => (
              <tr className={tw(`record-row ${quote.status === 'new' || quote.status === 'invoice_sent' || quote.status === 'awaiting_payment' || quote.status === 'payment_rejected' ? 'bg-warning-soft hover:bg-warning-soft' : ''}`)} key={quote.id} onDoubleClick={() => openQuote(quote)}>
                <td><button className={tw('record-link')} type="button" onClick={() => openQuote(quote)}>{quote.quote_number}</button></td>
                <td><div className={tw('quote-requester')}><strong>{quote.requester_contact_person}</strong><small>{quote.requester_company_name || quote.requester_email}</small></div></td>
                <td>{new Date(quote.created_at).toLocaleDateString()}</td>
                <td>{quote.items.reduce((total, item) => total + item.quantity, 0)}</td>
                <td>{quote.order_number || 'No order'}</td>
                <td><span className={tw(`status status-${quoteStatusKey(quote.status, quote.order_status)}`)}>{quoteStatusLabel(quote.status, quote.order_status)}</span></td>
                <td><button className={tw('table-action')} type="button" onClick={() => openQuote(quote)}>View</button></td>
              </tr>
            )) : <tr><td colSpan={7}>No quote requests found.</td></tr>}</tbody>
          </table>
        </div>
      </section>
      <Pagination
        page={page}
        pageSize={PAGE_SIZE}
        total={quoteTotal}
        loading={quotesQuery.isFetching}
        className="mt-3"
        onPageChange={setPage}
      />
      {selected ? (
        <div className={tw('editor-backdrop')} role="presentation" onMouseDown={closeQuote}>
          <aside className={tw('order-editor')} role="dialog" aria-modal="true" aria-labelledby="quote-details-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className={tw('panel-heading')}><div><p className={tw('eyebrow')}>QUOTE REQUEST</p><h2 id="quote-details-title">{selected.quote_number}</h2></div><button type="button" aria-label="Close quote details" onClick={closeQuote}><X /></button></div>
            <p>{selected.requester_contact_person}<br />{selected.requester_company_name ? <>{selected.requester_company_name}<br /></> : null}{selected.requester_email}<br />{selected.requester_phone}</p>
            {canManageQuotes && selected.status === 'new' ? <button className={tw('record-payment-link')} type="button" disabled={update.isPending} onClick={() => update.mutate({ quoteNumber: selected.quote_number, data: { status: 'reviewing' } })}>Start review</button> : null}
            {canManageQuotes && selected.status === 'reviewing' ? <button className={tw('record-payment-link')} type="button" disabled={update.isPending} onClick={() => update.mutate({ quoteNumber: selected.quote_number, data: { status: 'quote_approved' } })}><BadgeCheck size={17} />Approve quote for invoicing</button> : null}
            <div className={tw('order-editor-items')}>{selected.items.map((item) => <div key={item.id}><div className={tw('record-item-main')}><ProductThumbnail imageUrl={item.image_url} name={item.product_name} /><span>{item.product_name}<small>{item.sku || 'Product'} · Qty {item.quantity}</small></span></div>{invoiceFormOpen ? <label className={tw('quote-price-input')}>Unit price{item.bulk_price_applied ? <small>Bulk price</small> : null}<input type="number" min="0.01" step="0.01" value={itemPrices[item.id] ?? item.quoted_unit_price ?? item.suggested_unit_price ?? ''} onChange={(event) => setItemPrices((current) => ({ ...current, [item.id]: event.target.value }))} /></label> : <strong>{invoiceSent && item.quoted_line_total ? `$${Number(item.quoted_line_total).toFixed(2)}` : `Qty ${item.quantity}`}</strong>}</div>)}</div>
            {selected.coverage_targets?.length ? <section className="mt-5 border-t border-border-soft pt-5"><h3 className="mb-3 text-sm font-extrabold">Requested radio coverage</h3><div className="grid gap-2">{selected.coverage_targets.map((target) => <div className="flex items-center justify-between gap-4 rounded-control bg-surface-raised px-3 py-2 text-sm" key={target.order_item_id}><span className="min-w-0"><strong className="block truncate">{target.product_name}</strong><small className="text-text-soft">{target.product_sku || 'Radio'} · {target.order_number}</small></span><strong className="shrink-0">Qty {target.quantity}</strong></div>)}</div></section> : null}
            {selected.notes ? <p className={tw('quote-notes')}>{selected.notes}</p> : null}
            {selected.invoice_expires_at && <p>Payment deadline: {new Date(selected.invoice_expires_at).toLocaleString()}</p>}
            {canDiscussQuote ? <div className="mt-5 flex w-full flex-row flex-nowrap items-center gap-2.5"><input id="request-additional-information" className="m-0 size-4 shrink-0 accent-brand" type="checkbox" checked={requestAdditionalInformation} onChange={(event) => setRequestAdditionalInformation(event.target.checked)} /><label htmlFor="request-additional-information" className="m-0 inline text-sm font-bold leading-5">Open quote messages</label></div> : null}
            {requestAdditionalInformation && canDiscussQuote ? <section className="mt-5 border-t border-border-soft pt-5"><h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold"><MessageSquare size={17} />Review messages</h3><div ref={messagesRef} className="grid max-h-60 gap-2 overflow-y-auto rounded-control bg-surface-raised p-3" aria-live="polite">{selected.messages.length ? selected.messages.map((item) => <div className={item.sender_role === 'admin' ? 'ml-8 rounded-control bg-brand-soft p-3 text-sm' : 'mr-8 rounded-control border border-border bg-white p-3 text-sm'} key={item.id}><strong className="block text-xs">{item.author_name}</strong><p className="mt-1 whitespace-pre-wrap break-words text-text-subtle">{item.body}</p><small className="mt-1 block text-[10px] text-text-soft">{new Date(item.created_at).toLocaleString()}</small></div>) : <p className="text-sm text-text-soft">No messages yet. Send a message only if you need more information.</p>}</div><label className="mt-3 grid w-full gap-2 text-xs font-bold">Message<textarea ref={messageInputRef} rows={3} className="min-h-20 w-full resize-y overflow-y-auto rounded-control border border-border-input p-3 text-sm font-normal" value={message} onChange={(event) => setMessage(event.target.value)} /></label><button className={tw('record-payment-link')} type="button" disabled={!message.trim() || sendMessage.isPending} onClick={() => sendMessage.mutate()}><Send size={16} />Send message</button></section> : null}
            {canEditInvoice && invoiceSent ? <button className="mt-5 flex min-h-12 w-full items-center justify-between rounded-control border border-border bg-white px-4 py-3 text-left text-sm font-extrabold text-ink transition-colors hover:border-brand hover:text-brand" type="button" aria-expanded={revisingInvoice} onClick={() => setRevisingInvoice((value) => !value)}><span className="flex items-center gap-2.5"><FilePenLine size={18} />Revise invoice</span>{revisingInvoice ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</button> : null}
            {invoiceFormOpen ? <div className={tw('quote-pricing-form')}><h3>{invoiceSent ? 'Revise invoice' : 'Invoice'}</h3><label>Shipping<input type="number" min="0" step="0.01" value={quotedShipping ?? selected.quoted_shipping ?? '0.00'} onChange={(event) => setQuotedShipping(event.target.value)} /></label><label>Invoice terms<textarea rows={3} value={adminMessage ?? selected.admin_message ?? ''} onChange={(event) => setAdminMessage(event.target.value)} placeholder="Validity, delivery timing and terms" /></label><button type="button" disabled={!canSendInvoice || invoice.isPending} onClick={sendInvoice}><FileText size={17} />{invoice.isPending ? 'Sending...' : invoiceSent ? 'Update and resend invoice' : 'Send invoice'}</button></div> : null}
            {invoiceSent ? <dl className={tw('record-totals')}><div><dt>Subtotal</dt><dd>${Number(selected.quoted_subtotal).toFixed(2)}</dd></div><div><dt>Shipping</dt><dd>${Number(selected.quoted_shipping).toFixed(2)}</dd></div><div><dt>Invoice total</dt><dd>${Number(selected.quoted_total).toFixed(2)}</dd></div></dl> : null}
            {selected.invoice_pdf_url ? <button className={`${tw('record-payment-link')} !text-white [&>svg]:text-white`} type="button" disabled={downloadInvoice.isPending} onClick={() => downloadInvoice.mutate({ quoteNumber: selected.quote_number, invoiceNumber: selected.invoice_number || selected.quote_number })}><Download size={17} />{downloadInvoice.isPending ? 'Downloading...' : `Download ${selected.invoice_number}`}</button> : null}
            {selected.order_number ? <p>Invoice order: <strong>{selected.order_number}</strong></p> : <p>No order has been created from this quote.</p>}
            {selected.status === 'payment_rejected' ? <div className="mt-4 rounded-control border border-danger bg-danger-soft p-4 text-sm text-danger"><strong className="block text-ink">Payment rejected</strong><p className="mt-1">{selected.payment_rejection_reason}</p><p className="mt-2 text-text-subtle">The invoice remains unpaid and a corrected transfer can still be confirmed.</p></div> : null}
            {canConfirmBankPayments && awaitingBankReview ? confirmingBankTransfer ? (
              <section className="mt-3 rounded-control border border-warning bg-warning-soft p-4">
                <div className="flex items-start gap-3">
                  <CreditCard className="mt-0.5 shrink-0 text-warning" size={19} />
                  <div>
                    <h3 className="text-base font-extrabold text-ink">Confirm bank transfer received</h3>
                    <p className="mt-1 text-sm text-warning">This activates fulfillment and cannot be undone here. Corrections must use a refund or reversal event.</p>
                  </div>
                </div>
                <div className="mt-4 grid gap-3">
                  <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-control border border-warning bg-warning"><div className="bg-white p-3"><dt className="text-xs text-muted">Invoice reference</dt><dd className="mt-1 font-mono text-sm font-bold text-ink">{selected.invoice_number}</dd></div><div className="bg-white p-3"><dt className="text-xs text-muted">Exact amount</dt><dd className="mt-1 font-mono text-sm font-bold text-ink">${Number(selected.quoted_total).toFixed(2)}</dd></div></dl>
                  <label className="grid gap-2 text-xs font-bold text-ink">Bank transaction reference<input name="bankTransactionReference" autoComplete="off" placeholder="e.g. TXN-12345678" spellCheck={false} className="min-h-10 rounded-control border border-border-input bg-white px-3 text-sm font-normal" value={bankTransactionReference} onChange={(event) => setBankTransactionReference(event.target.value)} /></label>
                  {isAdminEmail(bankTransactionReference) && <p role="alert" className="text-sm text-red-600">Enter the bank transaction ID, not your email address.</p>}
                  <label className="grid gap-2 text-xs font-bold text-ink">Internal note <span className="font-normal text-muted">(optional)</span><textarea rows={2} className="rounded-control border border-border-input bg-white p-3 text-sm font-normal" value={bankTransferNote} onChange={(event) => setBankTransferNote(event.target.value)} /></label>
                  <input type="text" hidden readOnly autoComplete="username" name="username" value={user?.email ?? ''} />
                  <label className="grid gap-2 text-xs font-bold text-ink">Your password<input className="min-h-10 rounded-control border border-border-input bg-white px-3 text-sm font-normal" type="password" autoComplete="current-password" value={bankTransferPassword} onChange={(event) => setBankTransferPassword(event.target.value)} /></label>
                  <label className="flex items-start gap-2.5 text-sm font-bold text-ink"><input className="mt-0.5 size-4 shrink-0 accent-brand" type="checkbox" checked={confirmedInvoiceMatch} onChange={(event) => setConfirmedInvoiceMatch(event.target.checked)} /><span>I matched the invoice reference and exact amount to the bank statement.</span></label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button className={tw('table-action')} type="button" onClick={() => setConfirmingBankTransfer(false)}>Cancel</button>
                    <button className={tw('record-payment-link !mt-0')} type="button" disabled={isAdminEmail(bankTransactionReference) || !bankTransactionReference.trim() || !bankTransferPassword || !confirmedInvoiceMatch || confirmBankTransfer.isPending} onClick={() => confirmBankTransfer.mutate()}>{confirmBankTransfer.isPending ? 'Confirming...' : 'Confirm payment received'}</button>
                  </div>
                </div>
              </section>
            ) : <button className="mt-5 flex min-h-12 w-full items-center justify-between rounded-control border border-border bg-white px-4 py-3 text-left text-sm font-extrabold text-ink transition-colors hover:border-brand hover:text-brand" type="button" aria-expanded="false" onClick={() => { setRejectingBankTransfer(false); setConfirmingBankTransfer(true) }}><span className="flex items-center gap-2.5"><CreditCard size={18} />Confirm bank transfer received</span><ChevronDown size={18} /></button> : null}
            {canConfirmBankPayments && awaitingBankReview ? rejectingBankTransfer ? (
              <section className="mt-3 rounded-control border border-danger bg-danger-soft p-4">
                <div className="flex items-start gap-3"><Ban className="mt-0.5 shrink-0 text-danger" size={19} /><div><h3 className="text-base font-extrabold text-ink">Reject bank transfer</h3><p className="mt-1 text-sm text-danger">Use this only when the transfer cannot be matched or the amount is incorrect. The order remains unpaid.</p></div></div>
                <div className="mt-4 grid gap-3">
                  <label className="grid gap-2 text-xs font-bold text-ink">Bank transaction reference <span className="font-normal text-muted">(optional)</span><input name="rejectedTransactionReference" autoComplete="off" placeholder="e.g. TXN-12345678" spellCheck={false} className="min-h-10 rounded-control border border-border-input bg-white px-3 text-sm font-normal" value={rejectedTransactionReference} onChange={(event) => setRejectedTransactionReference(event.target.value)} /></label>
                  {isAdminEmail(rejectedTransactionReference) && <p role="alert" className="text-sm text-red-600">Enter the bank transaction ID, not your email address.</p>}
                  <label className="grid gap-2 text-xs font-bold text-ink">Reason shown to customer<textarea rows={3} className="rounded-control border border-border-input bg-white p-3 text-sm font-normal" value={bankRejectionReason} onChange={(event) => setBankRejectionReason(event.target.value)} /></label>
                  <input type="text" hidden readOnly autoComplete="username" name="username" value={user?.email ?? ''} />
                  <label className="grid gap-2 text-xs font-bold text-ink">Your password<input className="min-h-10 rounded-control border border-border-input bg-white px-3 text-sm font-normal" type="password" autoComplete="current-password" value={bankRejectionPassword} onChange={(event) => setBankRejectionPassword(event.target.value)} /></label>
                  <label className="flex items-start gap-2.5 text-sm font-bold text-ink"><input className="mt-0.5 size-4 shrink-0 accent-brand" type="checkbox" checked={confirmedRejection} onChange={(event) => setConfirmedRejection(event.target.checked)} /><span>I confirm this transfer must remain unpaid.</span></label>
                  <div className="flex flex-wrap items-center gap-2.5"><button className={tw('table-action')} type="button" onClick={() => setRejectingBankTransfer(false)}>Cancel</button><button className="inline-flex min-h-10 items-center gap-2 rounded-control border border-danger bg-danger px-4 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50" type="button" disabled={isAdminEmail(rejectedTransactionReference) || !bankRejectionReason.trim() || !bankRejectionPassword || !confirmedRejection || rejectBankTransfer.isPending} onClick={() => rejectBankTransfer.mutate()}>{rejectBankTransfer.isPending ? 'Rejecting...' : 'Reject payment'}</button></div>
                </div>
              </section>
            ) : <button className="mt-3 flex min-h-12 w-full items-center justify-between rounded-control border border-border bg-white px-4 py-3 text-left text-sm font-extrabold text-ink transition-colors hover:border-danger hover:text-danger" type="button" aria-expanded="false" onClick={() => { setConfirmingBankTransfer(false); setRejectingBankTransfer(true) }}><span className="flex items-center gap-2.5"><Ban size={18} />Reject bank transfer</span><ChevronDown size={18} /></button> : null}
            <StatusTimeline noun="Quote request" currentStatus={selected.status} initialStatus="new" createdAt={selected.created_at} updatedAt={selected.updated_at} steps={QUOTE_STEPS} />
            {canManageQuotes && ['new', 'reviewing', 'quote_approved'].includes(selected.status) ? (
              <div className={tw('quote-close-section')}>
                {!confirmingClose ? (
                  <button className={tw('quote-close-button')} type="button" onClick={() => setConfirmingClose(true)}><AlertTriangle size={17} />Cancel quote</button>
                ) : (
                  <div className={tw('quote-close-alert')} role="alertdialog" aria-labelledby="close-quote-title" aria-describedby="close-quote-description">
                    <AlertTriangle size={20} />
                    <div><strong id="close-quote-title">Cancel this quote?</strong><p id="close-quote-description">This ends the negotiation permanently. The quote cannot be reopened and no order will be created.</p></div>
                    <div><button type="button" onClick={() => setConfirmingClose(false)}>Keep negotiating</button><button type="button" onClick={() => update.mutate({ quoteNumber: selected.quote_number, data: { status: 'cancelled' } })} disabled={update.isPending}>Cancel quote</button></div>
                  </div>
                )}
              </div>
            ) : selected.status === 'cancelled' ? <p className={tw('quote-closed-note')}>This quote is cancelled and cannot be reopened.</p> : null}
          </aside>
        </div>
      ) : null}
    </main>
  )
}

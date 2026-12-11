"use client"

import { useState, useEffect, useMemo } from "react"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { CalendarIcon, Plus, Eye, Trash2, Search, Filter, X, Printer, ChevronsUpDown, Check, Receipt as ReceiptIcon, Banknote, CreditCard, Landmark } from "lucide-react"
import { format } from "date-fns"
import { cn } from "@/lib/utils"
import { toast } from "@/hooks/use-toast"
import { ReceiptForm } from "@/components/receipts/receipt-form"
import { receiptsApi, customersApi, type Receipt, type Customer } from "@/lib/api"
import { generateReceiptPDF, generateChequePDF, type ChequePrintData } from "@/lib/pdf-generator"
import { CustomerSelect } from "@/components/customer/customer-select"
import ReceiptsLoading from "./loading"

export default function ReceiptsPage() {
    const [receipts, setReceipts] = useState<Receipt[]>([])
    const [filteredReceipts, setFilteredReceipts] = useState<Receipt[]>([])
    const [loading, setLoading] = useState(true)
    const [isFormOpen, setIsFormOpen] = useState(false)
    const [viewingReceipt, setViewingReceipt] = useState<Receipt | null>(null)

    // Search and Filter states
    const [searchTerm, setSearchTerm] = useState("")
    const [customerFilter, setCustomerFilter] = useState<string>("all")
    const [allCustomers, setAllCustomers] = useState<Customer[]>([])
    const [dateFromFilter, setDateFromFilter] = useState<string>("")
    const [dateToFilter, setDateToFilter] = useState<string>("")

    // Pagination states
    const [currentPage, setCurrentPage] = useState(1)
    const [itemsPerPage, setItemsPerPage] = useState(10)
    const [paginatedReceipts, setPaginatedReceipts] = useState<Receipt[]>([])

    useEffect(() => {
        loadReceipts()
        loadCustomers()
    }, [])

    // Check for "view" query param on mount to open view dialog
    useEffect(() => {
        const queryParams = new URLSearchParams(window.location.search)
        const viewId = queryParams.get("view")
        if (viewId) {
            const loadAndOpen = async () => {
                try {
                    const receipt = await receiptsApi.getById(viewId)
                    setViewingReceipt(receipt)
                } catch (err) {
                    console.error("Failed to load receipt from query param viewId:", viewId, err)
                }
            }
            loadAndOpen()
        }
    }, [])

    // Filter receipts whenever receipts or filter criteria change
    useEffect(() => {
        filterReceipts()
    }, [receipts, searchTerm, customerFilter, dateFromFilter, dateToFilter])

    // Paginate filtered receipts whenever filters or pagination settings change
    useEffect(() => {
        paginateReceipts()
    }, [filteredReceipts, currentPage, itemsPerPage])

    const loadReceipts = async () => {
        try {
            setLoading(true)
            const data = await receiptsApi.getAll()
            setReceipts(data as Receipt[])
        } catch (error) {
            toast({
                title: "Error",
                description: error instanceof Error ? error.message : "Failed to load receipts",
                variant: "destructive",
            })
        } finally {
            setLoading(false)
        }
    }

    const loadCustomers = async () => {
        try {
            const data = await customersApi.getAll()
            setAllCustomers(data as Customer[])
        } catch (error) {
            console.error("Failed to load customers:", error)
        }
    }

    const filterReceipts = () => {
        let filtered = [...receipts]

        // Search by receipt number or customer name
        if (searchTerm) {
            filtered = filtered.filter(receipt =>
                receipt.receiptNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                receipt.customer?.name?.toLowerCase().includes(searchTerm.toLowerCase())
            )
        }

        // Filter by customer
        if (customerFilter && customerFilter !== "all") {
            filtered = filtered.filter(receipt => receipt.customerId === Number(customerFilter))
        }

        // Filter by date range
        if (dateFromFilter) {
            filtered = filtered.filter(receipt => new Date(receipt.receiptDate) >= new Date(dateFromFilter))
        }

        if (dateToFilter) {
            filtered = filtered.filter(receipt => new Date(receipt.receiptDate) <= new Date(dateToFilter))
        }

        setFilteredReceipts(filtered)
        setCurrentPage(1) // Reset to first page when filters change
    }

    const paginateReceipts = () => {
        const startIndex = (currentPage - 1) * itemsPerPage
        const endIndex = startIndex + itemsPerPage
        setPaginatedReceipts(filteredReceipts.slice(startIndex, endIndex))
    }

    const handleDeleteReceipt = async (id: number) => {
        if (!confirm("Are you sure you want to delete this receipt?")) return

        try {
            await receiptsApi.remove(id)
            toast({
                title: "Success",
                description: "Receipt deleted successfully",
            })
            await loadReceipts()
        } catch (error) {
            toast({
                title: "Error",
                description: error instanceof Error ? error.message : "Failed to delete receipt",
                variant: "destructive",
            })
        }
    }

    const handlePrintReceipt = (receipt: Receipt) => {
        try {
            generateReceiptPDF(receipt)
            toast({
                title: "Success",
                description: `Receipt ${receipt.receiptNo} PDF generated successfully`,
            })
        } catch (error) {
            toast({
                title: "Error",
                description: "Failed to generate receipt PDF",
                variant: "destructive",
            })
        }
    }

    const clearFilters = () => {
        setSearchTerm("")
        setCustomerFilter("all")
        setDateFromFilter("")
        setDateToFilter("")
    }

    const uniqueCustomers = Array.from(
        new Map(
            receipts
                .filter(r => r.customer)
                .map(r => [r.customer?.id, r.customer])
        ).values()
    )

    const summaryData = useMemo(() => {
        let totalCount = filteredReceipts.length
        let totalAmount = 0
        let cashCount = 0
        let cashAmount = 0
        let chequeCount = 0
        let chequeAmount = 0
        let bankOtherCount = 0
        let bankOtherAmount = 0

        for (const receipt of filteredReceipts) {
            const paid = typeof receipt.totalPaid === "number" ? receipt.totalPaid : parseFloat(String(receipt.totalPaid || 0))
            totalAmount += paid

            const payments = (receipt.receiptPayments && receipt.receiptPayments.length > 0)
                ? receipt.receiptPayments
                : (receipt.payments || [])

            let rCash = 0
            let rCheque = 0
            let rBankOther = 0

            if (payments.length > 0) {
                for (const p of payments) {
                    const amt = typeof p.paymentAmount === "number" ? p.paymentAmount : parseFloat(String(p.paymentAmount || 0))
                    const typeName = (p.PaymentType?.paymentTypeName || "").toLowerCase()
                    if (typeName.includes("cash") || p.paymentTypeId === 1) {
                        rCash += amt
                    } else if (typeName.includes("cheque") || p.paymentTypeId === 4) {
                        rCheque += amt
                    } else {
                        rBankOther += amt
                    }
                }
            } else {
                rCash += paid
            }

            if (rCash > 0) {
                cashCount++
                cashAmount += rCash
            }
            if (rCheque > 0) {
                chequeCount++
                chequeAmount += rCheque
            }
            if (rBankOther > 0) {
                bankOtherCount++
                bankOtherAmount += rBankOther
            }
        }

        return {
            totalCount,
            totalAmount,
            cashCount,
            cashAmount,
            chequeCount,
            chequeAmount,
            bankOtherCount,
            bankOtherAmount,
        }
    }, [filteredReceipts])

    const totalPages = Math.ceil(filteredReceipts.length / itemsPerPage)

    if (loading) return <ERPLayout><ReceiptsLoading /></ERPLayout>

    return (
        <ERPLayout>
            <div className="space-y-2.5">
                {/* Header with Create Button */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h1 className="text-xl font-bold leading-tight">Receipts</h1>
                        <p className="text-xs text-muted-foreground">Manage customer receipt payments</p>
                    </div>
                    <Button size="sm" onClick={() => setIsFormOpen(true)} className="h-8 text-xs gap-1.5">
                        <Plus className="h-3.5 w-3.5" />
                        Create Receipt
                    </Button>
                </div>

                {/* Summary Cards - Compact */}
                <div className="grid gap-2.5 grid-cols-2 md:grid-cols-4">
                    <Card className="border-l-4 border-l-slate-600">
                        <CardContent className="px-3 py-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-medium text-muted-foreground">Total Receipts</span>
                                <ReceiptIcon className="h-3.5 w-3.5 text-slate-500" />
                            </div>
                            <div className="flex items-baseline justify-between gap-2 mt-1">
                                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.totalCount}</span>
                                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                                    LKR {summaryData.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="border-l-4 border-l-green-500">
                        <CardContent className="px-3 py-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-medium text-muted-foreground">Cash Receipts</span>
                                <Banknote className="h-3.5 w-3.5 text-green-500" />
                            </div>
                            <div className="flex items-baseline justify-between gap-2 mt-1">
                                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.cashCount}</span>
                                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                                    LKR {summaryData.cashAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="border-l-4 border-l-blue-500">
                        <CardContent className="px-3 py-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-medium text-muted-foreground">Cheque Receipts</span>
                                <CreditCard className="h-3.5 w-3.5 text-blue-500" />
                            </div>
                            <div className="flex items-baseline justify-between gap-2 mt-1">
                                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.chequeCount}</span>
                                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                                    LKR {summaryData.chequeAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="border-l-4 border-l-purple-500">
                        <CardContent className="px-3 py-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-medium text-muted-foreground">Bank & Other</span>
                                <Landmark className="h-3.5 w-3.5 text-purple-500" />
                            </div>
                            <div className="flex items-baseline justify-between gap-2 mt-1">
                                <span className="text-lg font-bold leading-none tabular-nums">{summaryData.bankOtherCount}</span>
                                <span className="text-[11px] font-medium text-muted-foreground tabular-nums truncate">
                                    LKR {summaryData.bankOtherAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </CardContent>
                    </Card>
                </div>

                {/* Filters & Receipts Table Card */}
                <Card>
                    <CardHeader className="p-2 bg-slate-50/70 border-b border-slate-200/80">
                        <div className="flex flex-wrap items-center gap-1.5 w-full text-[11px]">
                            <div className="relative">
                                <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-gray-400" />
                                <Input
                                    id="search"
                                    placeholder="Search receipt # or customer..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    className="pl-7 h-7 text-[11px] w-48 sm:w-56 bg-white"
                                />
                            </div>

                            <CustomerSelect
                                customers={allCustomers}
                                value={customerFilter === "all" ? 0 : Number(customerFilter)}
                                onValueChange={(id) => setCustomerFilter(id === 0 ? "all" : String(id))}
                                placeholder="All Customers"
                                className="h-7 text-[11px] font-normal w-[190px] sm:w-[210px] bg-white"
                            />

                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button
                                        id="date-from"
                                        variant="outline"
                                        size="sm"
                                        className={cn(
                                            "h-7 px-2 justify-start text-left font-normal text-[11px] min-w-[120px] gap-1 bg-white",
                                            !dateFromFilter && "text-muted-foreground"
                                        )}
                                    >
                                        <CalendarIcon className="h-3 w-3 text-slate-500 shrink-0" />
                                        <span>{dateFromFilter ? format(new Date(dateFromFilter), "dd MMM yyyy") : "From Date"}</span>
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent align="start" className="w-auto p-0">
                                    <Calendar
                                        mode="single"
                                        selected={dateFromFilter ? new Date(dateFromFilter) : undefined}
                                        onSelect={(date) => setDateFromFilter(date ? format(date, "yyyy-MM-dd") : "")}
                                    />
                                </PopoverContent>
                            </Popover>

                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button
                                        id="date-to"
                                        variant="outline"
                                        size="sm"
                                        className={cn(
                                            "h-7 px-2 justify-start text-left font-normal text-[11px] min-w-[120px] gap-1 bg-white",
                                            !dateToFilter && "text-muted-foreground"
                                        )}
                                    >
                                        <CalendarIcon className="h-3 w-3 text-slate-500 shrink-0" />
                                        <span>{dateToFilter ? format(new Date(dateToFilter), "dd MMM yyyy") : "To Date"}</span>
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent align="start" className="w-auto p-0">
                                    <Calendar
                                        mode="single"
                                        selected={dateToFilter ? new Date(dateToFilter) : undefined}
                                        onSelect={(date) => setDateToFilter(date ? format(date, "yyyy-MM-dd") : "")}
                                    />
                                </PopoverContent>
                            </Popover>

                            {(searchTerm || customerFilter !== "all" || dateFromFilter || dateToFilter) && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={clearFilters}
                                    className="h-7 px-2 text-[11px] text-slate-500 hover:text-red-600 ml-auto flex items-center gap-1"
                                >
                                    <X className="h-3 w-3" />
                                    Clear
                                </Button>
                            )}
                        </div>
                    </CardHeader>

                    <CardContent className="p-0">
                        {paginatedReceipts.length === 0 ? (
                            <div className="text-center py-6 text-xs text-muted-foreground">
                                No receipts found
                            </div>
                        ) : (
                            <>
                                <div className="overflow-x-auto">
                                    <Table className="text-[11px]">
                                        <TableHeader>
                                            <TableRow className="bg-slate-100/90 h-7 hover:bg-slate-100/90">
                                                <TableHead className="py-1 px-2.5 h-7">Receipt #</TableHead>
                                                <TableHead className="py-1 px-2.5 h-7">Date</TableHead>
                                                <TableHead className="py-1 px-2.5 h-7">Customer</TableHead>
                                                <TableHead className="py-1 px-2.5 h-7 text-center">Invoices</TableHead>
                                                <TableHead className="py-1 px-2.5 h-7 text-right">Total Paid (LKR)</TableHead>
                                                <TableHead className="py-1 px-2.5 h-7 text-center">Actions</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {paginatedReceipts.map((receipt) => (
                                                <TableRow key={receipt.id} className="hover:bg-slate-50/90 transition">
                                                    <TableCell className="py-1.5 px-2.5 font-semibold text-blue-700 whitespace-nowrap">
                                                        {receipt.receiptNo}
                                                    </TableCell>
                                                    <TableCell className="py-1.5 px-2.5 whitespace-nowrap">
                                                        {format(new Date(receipt.receiptDate), "dd-MMM-yyyy")}
                                                    </TableCell>
                                                    <TableCell className="py-1.5 px-2.5 font-medium text-slate-900">
                                                        {receipt.customer?.name || "-"}
                                                    </TableCell>
                                                    <TableCell className="py-1.5 px-2.5 text-center">
                                                        <Badge variant="outline" className="font-mono text-[10px] px-1.5 py-0 h-5">
                                                            {receipt.receiptInvoices?.length || 0}
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell className="py-1.5 px-2.5 text-right font-semibold text-green-700 tabular-nums whitespace-nowrap">
                                                        {receipt.totalPaid.toLocaleString("en-US", {
                                                            minimumFractionDigits: 2,
                                                            maximumFractionDigits: 2
                                                        })}
                                                    </TableCell>
                                                    <TableCell className="py-1.5 px-2.5 text-center">
                                                        <div className="flex items-center justify-center gap-1">
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => setViewingReceipt(receipt)}
                                                                title="View Receipt"
                                                                className="h-6 w-6 p-0 text-blue-600"
                                                            >
                                                                <Eye className="h-3.5 w-3.5" />
                                                            </Button>

                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => handlePrintReceipt(receipt)}
                                                                className="h-6 w-6 p-0 text-green-600"
                                                                title="Print Receipt PDF"
                                                            >
                                                                <Printer className="h-3.5 w-3.5" />
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </div>
                                <div className="flex items-center justify-between text-[11px] text-muted-foreground px-3 py-1.5 border-t bg-slate-50/40">
                                    <span>
                                        Showing {paginatedReceipts.length > 0 ? (currentPage - 1) * itemsPerPage + 1 : 0}-
                                        {Math.min(currentPage * itemsPerPage, filteredReceipts.length)} of {filteredReceipts.length} receipts
                                    </span>
                                    {(searchTerm || customerFilter !== "all" || dateFromFilter || dateToFilter) && (
                                        <span className="flex items-center text-blue-600 font-medium">
                                            <Search className="mr-1 h-3 w-3" />
                                            Filters active
                                        </span>
                                    )}
                                </div>
                            </>
                        )}

                        {/* Compact Pagination */}
                        {totalPages > 1 && (
                            <div className="flex items-center justify-between px-3 py-2 border-t text-xs">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-muted-foreground">Show</span>
                                    <Select
                                        value={itemsPerPage.toString()}
                                        onValueChange={(value) => {
                                            setItemsPerPage(Number(value))
                                            setCurrentPage(1)
                                        }}
                                    >
                                        <SelectTrigger id="items-per-page" className="w-16 h-7 text-xs">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem className="text-xs" value="5">5</SelectItem>
                                            <SelectItem className="text-xs" value="10">10</SelectItem>
                                            <SelectItem className="text-xs" value="25">25</SelectItem>
                                            <SelectItem className="text-xs" value="50">50</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <span className="text-[11px] text-muted-foreground">entries</span>
                                </div>

                                <div className="flex items-center gap-1.5">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                        disabled={currentPage === 1}
                                    >
                                        Previous
                                    </Button>
                                    <span className="text-[11px] text-muted-foreground">
                                        Page <b className="text-slate-900">{currentPage}</b> of {totalPages}
                                    </span>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                        disabled={currentPage === totalPages}
                                    >
                                        Next
                                    </Button>
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {/* Receipt Form Dialog */}
            <ReceiptForm
                isOpen={isFormOpen}
                onClose={() => setIsFormOpen(false)}
                onSuccess={loadReceipts}
            />

            {/* Receipt Details Dialog - Compact */}
            {viewingReceipt && (
                <div
                    className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3"
                    onClick={() => setViewingReceipt(null)}
                >
                    <Card className="w-full max-w-4xl max-h-[92vh] overflow-y-auto shadow-xl" onClick={e => e.stopPropagation()}>
                        <CardHeader className="px-3.5 py-2.5 border-b flex flex-row items-center justify-between space-y-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <CardTitle className="text-base font-bold tracking-tight">
                                    Receipt {viewingReceipt.receiptNo}
                                </CardTitle>
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-5 bg-blue-50 text-blue-700 border-blue-200 font-medium">
                                    {format(new Date(viewingReceipt.receiptDate), "dd MMM yyyy")}
                                </Badge>
                            </div>
                            <button
                                onClick={() => setViewingReceipt(null)}
                                className="rounded p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                                title="Close"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </CardHeader>
                        <CardContent className="p-3.5 space-y-2.5 text-xs">
                            {/* Receipt Metadata Strip */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-3 gap-y-1.5 bg-slate-50 border border-slate-200/80 px-2.5 py-2 rounded-md">
                                <div>
                                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Receipt No.</div>
                                    <div className="text-xs font-semibold text-slate-900">{viewingReceipt.receiptNo}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Date</div>
                                    <div className="text-xs font-medium">{format(new Date(viewingReceipt.receiptDate), "dd MMM yyyy")}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Customer</div>
                                    <div className="text-xs font-semibold text-slate-900 truncate">{viewingReceipt.customer?.name || "-"}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Created By</div>
                                    <div className="text-xs font-medium">{viewingReceipt.createdByUsername || "-"}</div>
                                </div>
                            </div>

                            {/* Invoices */}
                            {viewingReceipt.invoices && viewingReceipt.invoices.length > 0 && (
                                <div>
                                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                                        Invoices Paid ({viewingReceipt.invoices.length})
                                    </div>
                                    <div className="border rounded-md overflow-hidden">
                                        <div className="max-h-[200px] overflow-y-auto">
                                            <Table className="text-[11px]">
                                                <TableHeader className="sticky top-0 z-10 bg-slate-100">
                                                    <TableRow className="h-7 hover:bg-slate-100">
                                                        <TableHead className="py-1 px-2 h-7">Invoice #</TableHead>
                                                        <TableHead className="py-1 px-2 h-7 text-right">Invoice Total</TableHead>
                                                        <TableHead className="py-1 px-2 h-7 text-right">Amount Received</TableHead>
                                                        <TableHead className="py-1 px-2 h-7 text-right">Balance Remaining</TableHead>
                                                    </TableRow>
                                                </TableHeader>
                                                <TableBody>
                                                    {viewingReceipt.invoices.map((inv, idx) => (
                                                        <TableRow key={idx} className="hover:bg-slate-50/80">
                                                            <TableCell className="py-1 px-2 font-medium text-blue-700">
                                                                {inv.invoice?.invoiceNumber || `Invoice ${inv.invoiceId}`}
                                                            </TableCell>
                                                            <TableCell className="py-1 px-2 text-right tabular-nums">
                                                                {inv.invoiceAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                            </TableCell>
                                                            <TableCell className="py-1 px-2 text-right font-semibold text-green-700 tabular-nums">
                                                                {inv.paidAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                            </TableCell>
                                                            <TableCell className="py-1 px-2 text-right text-orange-600 tabular-nums">
                                                                {inv.balanceAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                            </TableCell>
                                                        </TableRow>
                                                    ))}
                                                </TableBody>
                                            </Table>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Payment Methods & Credit Note Set-offs Grid */}
                            {((viewingReceipt.payments && viewingReceipt.payments.length > 0) ||
                                (viewingReceipt.creditNoteSetOffs && viewingReceipt.creditNoteSetOffs.length > 0)) && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                    {viewingReceipt.payments && viewingReceipt.payments.length > 0 && (
                                        <div className={viewingReceipt.creditNoteSetOffs && viewingReceipt.creditNoteSetOffs.length > 0 ? "" : "md:col-span-2"}>
                                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                                                Payment Methods ({viewingReceipt.payments.length})
                                            </div>
                                            <div className="space-y-1">
                                                {viewingReceipt.payments.map((payment, idx) => (
                                                    <div key={idx} className="flex justify-between items-center px-2.5 py-1.5 bg-slate-50 rounded-md border">
                                                        <div className="min-w-0">
                                                            <div className="font-medium text-xs text-slate-900">
                                                                {payment.PaymentType?.paymentTypeName || `Payment Type ${payment.paymentTypeId}`}
                                                            </div>
                                                            <div className="flex flex-wrap gap-x-2 text-[10px] text-muted-foreground">
                                                                {payment.referenceNo && <span>Ref: {payment.referenceNo}</span>}
                                                                {payment.chequeNo && <span>Cheque #: {payment.chequeNo}</span>}
                                                            </div>
                                                        </div>
                                                        <div className="font-semibold text-xs tabular-nums text-slate-900 whitespace-nowrap ml-2">
                                                            LKR {payment.paymentAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {viewingReceipt.creditNoteSetOffs && viewingReceipt.creditNoteSetOffs.length > 0 && (
                                        <div className={viewingReceipt.payments && viewingReceipt.payments.length > 0 ? "" : "md:col-span-2"}>
                                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                                                Credit Note Set-offs ({viewingReceipt.creditNoteSetOffs.length})
                                            </div>
                                            <div className="space-y-1">
                                                {viewingReceipt.creditNoteSetOffs.map((setoff, idx) => (
                                                    <div key={idx} className="flex justify-between items-center px-2.5 py-1.5 bg-purple-50/70 rounded-md border border-purple-200/80">
                                                        <span className="font-medium text-xs text-purple-900">
                                                            CN #{setoff.creditNoteNumber || `CN ${setoff.creditNoteId}`}
                                                        </span>
                                                        <span className="font-semibold text-xs text-purple-700 tabular-nums whitespace-nowrap ml-2">
                                                            LKR {Number(setoff.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Settled Cheques */}
                            {viewingReceipt.settledCheques && viewingReceipt.settledCheques.length > 0 && (
                                <div>
                                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                                        Settled Returned / Cancelled Cheques ({viewingReceipt.settledCheques.length})
                                    </div>
                                    <div className="border rounded-md overflow-hidden">
                                        <Table className="text-[11px]">
                                            <TableHeader>
                                                <TableRow className="bg-slate-100 h-7">
                                                    <TableHead className="py-1 px-2 h-7">Cheque #</TableHead>
                                                    <TableHead className="py-1 px-2 h-7">Status</TableHead>
                                                    <TableHead className="py-1 px-2 h-7 text-right">Settled Amount</TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {viewingReceipt.settledCheques.map((settlement, idx) => (
                                                    <TableRow key={idx}>
                                                        <TableCell className="py-1 px-2 font-medium">
                                                            {settlement.cheque?.chequeNo || settlement.receiptPaymentId}
                                                        </TableCell>
                                                        <TableCell className="py-1 px-2">
                                                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 text-orange-600 border-orange-200 bg-orange-50">
                                                                {settlement.cheque?.status || "N/A"}
                                                            </Badge>
                                                        </TableCell>
                                                        <TableCell className="py-1 px-2 text-right font-semibold text-orange-600 tabular-nums">
                                                            {Number(settlement.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                                        </TableCell>
                                                    </TableRow>
                                                ))}
                                            </TableBody>
                                        </Table>
                                    </div>
                                </div>
                            )}

                            {/* Remarks + Settlement Breakdown Footer */}
                            <div className="flex flex-col md:flex-row justify-between items-start gap-2.5">
                                <div className="flex-1 w-full">
                                    {viewingReceipt.remarks && (
                                        <div className="bg-slate-50 border rounded-md px-2.5 py-2">
                                            <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Remarks</div>
                                            <p className="text-xs text-slate-800">{viewingReceipt.remarks}</p>
                                        </div>
                                    )}
                                </div>

                                <div className="w-full md:w-[280px] shrink-0 bg-blue-50/70 px-3 py-2 rounded-md border border-blue-200/80 space-y-1 text-xs tabular-nums">
                                    <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-800 pb-0.5 border-b border-blue-200/60">
                                        Settlement Breakdown
                                    </div>
                                    <div className="flex justify-between items-center text-slate-700">
                                        <span>Cash/Bank Payments</span>
                                        <span className="font-semibold">
                                            LKR {(viewingReceipt.totalPaid - (viewingReceipt.settledCheques?.reduce((sum, s) => sum + Number(s.amount), 0) || 0)).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>

                                    {viewingReceipt.settledCheques && viewingReceipt.settledCheques.length > 0 && (
                                        <div className="flex justify-between items-center text-slate-700">
                                            <span>Cheque Settlement</span>
                                            <span className="font-semibold text-orange-600">
                                                LKR {viewingReceipt.settledCheques.reduce((sum, s) => sum + Number(s.amount), 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    )}

                                    {(Number(viewingReceipt.totalCreditNoteAmount) || 0) > 0 && (
                                        <div className="flex justify-between items-center text-slate-700">
                                            <span>Credit Note Set-off</span>
                                            <span className="font-semibold text-purple-700">
                                                LKR {Number(viewingReceipt.totalCreditNoteAmount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    )}

                                    {(Number(viewingReceipt.totalReturnAmount) || 0) > 0 && (
                                        <div className="flex justify-between items-center text-slate-700">
                                            <span>Return Set-off</span>
                                            <span className="font-semibold text-red-600">
                                                LKR {Number(viewingReceipt.totalReturnAmount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    )}

                                    <div className="flex justify-between items-center pt-1 border-t border-blue-200 font-bold text-sm">
                                        <span>Total Settled</span>
                                        <span className="text-blue-700">
                                            LKR {(Number(viewingReceipt.totalPaid) + (Number(viewingReceipt.totalCreditNoteAmount) || 0) + (Number(viewingReceipt.totalReturnAmount) || 0)).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            {/* Action Buttons */}
                            <div className="flex justify-between items-center pt-2 border-t gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handlePrintReceipt(viewingReceipt)}
                                    className="h-7 px-2.5 text-xs text-purple-700 border-purple-200 hover:bg-purple-50"
                                >
                                    <Printer className="mr-1.5 h-3.5 w-3.5" />
                                    Print PDF
                                </Button>

                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={() => setViewingReceipt(null)}
                                >
                                    Close
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}
        </ERPLayout>
    )
}

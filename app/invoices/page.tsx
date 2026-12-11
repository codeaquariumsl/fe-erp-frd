"use client"

import { useState, useEffect } from "react"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { CalendarIcon, Plus, Edit, Trash2, FileText, CheckCircle, XCircle, Eye, Printer, Search, Filter, X, Package, ChevronsUpDown, Check, FileSpreadsheet, FileDown, Loader2, ChevronDown } from "lucide-react"
import { format, addDays } from "date-fns"
import { cn } from "@/lib/utils"
import { toast } from "@/hooks/use-toast"
import jsPDF from "jspdf"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { generateInvoiceListExcel } from "@/lib/excel-generator"
import {
    invoicesApi,
    customersApi,
    salesOrdersApi,
    deliveryOrdersApi,
    itemsApi,
    documentSequenceApi,
    usersApi,
    type Invoice,
    type Customer,
    type SalesOrder,
    type Item,
    type InvoiceItem,
    type CreateInvoiceRequest,
    type UpdateInvoiceRequest,
    type User,
} from "@/lib/api"
import InvoicesLoading from "./loading"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"

const initialFormData: Omit<Invoice, 'id'> = {
    DeliveryOrder: null,
    SalesOrder: null,
    invoiceNumber: "",
    customerId: 0,
    salesOrderId: undefined,
    deliveryOrderId: undefined,
    invoiceDate: format(new Date(), "yyyy-MM-dd"),
    items: [],
}

export default function InvoicesPage() {
    // Page data – only the current page's rows + static lookup data
    const [invoices, setInvoices] = useState<Invoice[]>([])        // current page rows
    const [totalInvoices, setTotalInvoices] = useState(0)           // total count from server
    const [totalPages, setTotalPages] = useState(1)
    const [customers, setCustomers] = useState<Customer[]>([])
    const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([])
    const [deliveryOrders, setDeliveryOrders] = useState<any[]>([])
    const [items, setItems] = useState<Item[]>([])
    const [salesPersons, setSalesPersons] = useState<User[]>([])
    const [loading, setLoading] = useState(true)
    const [isDialogOpen, setIsDialogOpen] = useState(false)
    const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null)
    const [formData, setFormData] = useState<Omit<Invoice, 'id'>>(initialFormData)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [viewingInvoice, setViewingInvoice] = useState<Invoice | null>(null)
    const [isViewDialogOpen, setIsViewDialogOpen] = useState(false)
    const [cancelReason, setCancelReason] = useState("")

    // Search and Filter states
    const [searchTerm, setSearchTerm] = useState("")
    const [statusFilter, setStatusFilter] = useState<string>("all")
    const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>("all")
    const [customerFilter, setCustomerFilter] = useState<string>("all")
    const [salesPersonFilter, setSalesPersonFilter] = useState<string>("all")
    const [dateFromFilter, setDateFromFilter] = useState<string>("")
    const [dateToFilter, setDateToFilter] = useState<string>("")
    const [customerFilterOpen, setCustomerFilterOpen] = useState(false)
    const [exporting, setExporting] = useState(false)

    // Pagination states
    const [currentPage, setCurrentPage] = useState(1)
    const [itemsPerPage, setItemsPerPage] = useState(10)

    // Load invoices whenever page / filters change
    useEffect(() => {
        fetchInvoices()
    }, [currentPage, itemsPerPage, searchTerm, statusFilter, paymentStatusFilter, customerFilter, salesPersonFilter, dateFromFilter, dateToFilter])

    // Load static lookup data once on mount
    useEffect(() => {
        loadLookups()
    }, [])

    // Check for "view" query param on mount to open view dialog
    useEffect(() => {
        const queryParams = new URLSearchParams(window.location.search)
        const viewId = queryParams.get("view")
        if (viewId) {
            const loadAndOpen = async () => {
                try {
                    const invoice = await invoicesApi.getById(viewId)
                    setViewingInvoice(invoice)
                    setIsViewDialogOpen(true)
                } catch (err) {
                    console.error("Failed to load invoice from query param viewId:", viewId, err)
                }
            }
            loadAndOpen()
        }
    }, [])

    // ── Server-side fetch ───────────────────────────────────────────────────
    const fetchInvoices = async () => {
        try {
            setLoading(true)
            const result = await invoicesApi.getAll({
                page: currentPage,
                limit: itemsPerPage,
                search: searchTerm || undefined,
                status: statusFilter !== "all" ? statusFilter : undefined,
                paymentStatus: paymentStatusFilter !== "all" ? paymentStatusFilter : undefined,
                customerId: customerFilter !== "all" ? customerFilter : undefined,
                salesPersonId: salesPersonFilter !== "all" ? salesPersonFilter : undefined,
                dateFrom: dateFromFilter || undefined,
                dateTo: dateToFilter || undefined,
            })
            setInvoices(result.data)
            setTotalInvoices(result.pagination.total)
            setTotalPages(result.pagination.totalPages)
        } catch (error) {
            console.error("Failed to load invoices:", error)
            toast({
                title: "Failed to load invoices",
                description: "Could not fetch invoices from server.",
                variant: "destructive"
            })
        } finally {
            setLoading(false)
        }
    }

    // ── Static lookups (load once) ─────────────────────────────────────────
    const loadLookups = async () => {
        try {
            const [
                customersData,
                // salesOrdersData  ,
                // deliveryOrdersData,
                itemsData,
                salesPersonsData
            ] = await Promise.all([
                customersApi.getAll<Customer>(),
                // salesOrdersApi.getAll(),
                // deliveryOrdersApi.getAll(),
                itemsApi.getAll(),
                usersApi.getSalesPersons()
            ])
            setCustomers(customersData)
            // setSalesOrders(salesOrdersData)
            // setDeliveryOrders(deliveryOrdersData)
            setItems(Array.isArray(itemsData) ? itemsData : (itemsData as any).data || [])
            setSalesPersons(salesPersonsData || [])
        } catch (error) {
            console.error("Failed to load lookup data:", error)
            toast({
                title: "Failed to load data",
                description: "Failed to load lookup data from server.",
                variant: "destructive"
            })
        }
    }

    const getTotalPages = () => totalPages

    const handlePageChange = (page: number) => {
        setCurrentPage(page)
    }

    const handleItemsPerPageChange = (value: string) => {
        setItemsPerPage(parseInt(value))
        setCurrentPage(1)
    }

    const clearFilters = () => {
        setSearchTerm("")
        setStatusFilter("all")
        setPaymentStatusFilter("all")
        setCustomerFilter("all")
        setSalesPersonFilter("all")
        setDateFromFilter("")
        setDateToFilter("")
        setCurrentPage(1)
    }

    const handleExportExcel = async (scope: "all" | "current" = "all") => {
        try {
            setExporting(true)

            const selectedCustomer = customers.find(c => c.id.toString() === customerFilter)
            const selectedSalesPerson = salesPersons.find(sp => sp.id.toString() === salesPersonFilter)

            const filterSummary = {
                search: searchTerm || undefined,
                status: statusFilter !== "all" ? statusFilter : undefined,
                paymentStatus: paymentStatusFilter !== "all" ? paymentStatusFilter : undefined,
                customerName: selectedCustomer ? selectedCustomer.name : undefined,
                salesPersonName: selectedSalesPerson ? (selectedSalesPerson.fullName || selectedSalesPerson.username) : undefined,
                dateFrom: dateFromFilter || undefined,
                dateTo: dateToFilter || undefined,
            }

            let invoicesToExport: Invoice[] = []

            if (scope === "current") {
                if (invoices.length === 0) {
                    toast({
                        title: "No data to export",
                        description: "The current page has no invoices to export.",
                        variant: "destructive",
                    })
                    return
                }
                invoicesToExport = invoices
            } else {
                // Fetch first page with 500 limit
                const firstResult = await invoicesApi.getAll({
                    page: 1,
                    limit: 500,
                    search: searchTerm || undefined,
                    status: statusFilter !== "all" ? statusFilter : undefined,
                    paymentStatus: paymentStatusFilter !== "all" ? paymentStatusFilter : undefined,
                    customerId: customerFilter !== "all" ? customerFilter : undefined,
                    salesPersonId: salesPersonFilter !== "all" ? salesPersonFilter : undefined,
                    dateFrom: dateFromFilter || undefined,
                    dateTo: dateToFilter || undefined,
                })

                let allRows = [...(firstResult.data || [])]
                const totalPagesCount = firstResult.pagination?.totalPages || 1

                if (totalPagesCount > 1) {
                    const remainingPagePromises = []
                    for (let p = 2; p <= totalPagesCount; p++) {
                        remainingPagePromises.push(
                            invoicesApi.getAll({
                                page: p,
                                limit: 500,
                                search: searchTerm || undefined,
                                status: statusFilter !== "all" ? statusFilter : undefined,
                                paymentStatus: paymentStatusFilter !== "all" ? paymentStatusFilter : undefined,
                                customerId: customerFilter !== "all" ? customerFilter : undefined,
                                salesPersonId: salesPersonFilter !== "all" ? salesPersonFilter : undefined,
                                dateFrom: dateFromFilter || undefined,
                                dateTo: dateToFilter || undefined,
                            })
                        )
                    }
                    const additionalResults = await Promise.all(remainingPagePromises)
                    additionalResults.forEach(res => {
                        if (res?.data) {
                            allRows = allRows.concat(res.data)
                        }
                    })
                }

                if (allRows.length === 0) {
                    toast({
                        title: "No data to export",
                        description: "No invoices match the current filter criteria.",
                        variant: "destructive",
                    })
                    return
                }
                invoicesToExport = allRows
            }

            generateInvoiceListExcel(invoicesToExport, {
                filterSummary,
                scope: scope === "current" ? `Current Page (${currentPage})` : "All Filtered Invoices",
                customers,
            })

            toast({
                title: "Excel Export Generated",
                description: `Successfully exported ${invoicesToExport.length} invoice${invoicesToExport.length === 1 ? '' : 's'} with items detail.`,
            })
        } catch (error: any) {
            console.error("Failed to export invoices to Excel:", error)
            toast({
                title: "Export failed",
                description: error?.message || "Could not generate Excel export.",
                variant: "destructive",
            })
        } finally {
            setExporting(false)
        }
    }

    // Status Filter Component
    const StatusFilter = () => (
        <div className="space-y-1 w-full">
            <Label className="text-xs font-medium text-gray-500">Status</Label>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8">
                    <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                </SelectContent>
            </Select>
        </div>
    )

    // Payment Status Filter Component
    const PaymentStatusFilter = () => (
        <div className="space-y-1 w-full">
            <Label className="text-xs font-medium text-gray-500">Payment Status</Label>
            <Select value={paymentStatusFilter} onValueChange={setPaymentStatusFilter}>
                <SelectTrigger className="h-8">
                    <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="partially_paid">Partially Paid</SelectItem>
                    <SelectItem value="unpaid">Unpaid</SelectItem>
                </SelectContent>
            </Select>
        </div>
    )

    // Customer Filter Component - Searchable Combobox
    const CustomerFilter = () => {
        const selectedCustomer = customers.find(c => c.id.toString() === customerFilter)
        return (
            <div className="space-y-1 w-full">
                <Label className="text-xs font-medium text-gray-500">Customer</Label>
                <Popover open={customerFilterOpen} onOpenChange={setCustomerFilterOpen}>
                    <PopoverTrigger asChild>
                        <Button
                            variant="outline"
                            role="combobox"
                            aria-expanded={customerFilterOpen}
                            className="h-8 w-full justify-between text-xs font-normal truncate"
                        >
                            <span className="truncate">
                                {selectedCustomer ? selectedCustomer.name : "All Customers"}
                            </span>
                            <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-50" />
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-max p-0" align="start">
                        <Command>
                            <CommandInput placeholder="Search customer..." className="h-8 text-xs" />
                            <CommandList>
                                <CommandEmpty>No customer found.</CommandEmpty>
                                <CommandGroup>
                                    <CommandItem
                                        value="all"
                                        onSelect={() => {
                                            setCustomerFilter("all")
                                            setCustomerFilterOpen(false)
                                        }}
                                    >
                                        <Check className={cn("mr-2 h-3 w-3", customerFilter === "all" ? "opacity-100" : "opacity-0")} />
                                        All Customers
                                    </CommandItem>
                                    {customers.map((customer) => (
                                        <CommandItem
                                            key={customer.id}
                                            value={customer.name}
                                            onSelect={() => {
                                                setCustomerFilter(customer.id.toString())
                                                setCustomerFilterOpen(false)
                                            }}
                                        >
                                            <Check className={cn("mr-2 h-3 w-3", customerFilter === customer.id.toString() ? "opacity-100" : "opacity-0")} />
                                            {customer.name}
                                        </CommandItem>
                                    ))}
                                </CommandGroup>
                            </CommandList>
                        </Command>
                    </PopoverContent>
                </Popover>
            </div>
        )
    }

    // Sales Person Filter Component
    const SalesPersonFilter = () => (
        <div className="space-y-1 w-full">
            <Label className="text-xs font-medium text-gray-500">Sales Person</Label>
            <Select value={salesPersonFilter} onValueChange={setSalesPersonFilter}>
                <SelectTrigger className="h-8">
                    <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    {salesPersons.map((sp) => (
                        <SelectItem key={sp.id} value={sp.id.toString()}>
                            {sp.fullName || sp.username}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )

    // Date Filter Component
    const DateFilter = ({ label, value, onChange }: { label: string, value: string, onChange: (date: string) => void }) => (
        <div className="space-y-1">
            <Label className="text-xs font-medium text-gray-500">{label}</Label>
            <Popover>
                <PopoverTrigger asChild>
                    <Button
                        variant="outline"
                        className={cn(
                            "h-8 w-full justify-start text-left font-normal text-xs",
                            !value && "text-muted-foreground"
                        )}
                    >
                        <CalendarIcon className="mr-1 h-3 w-3" />
                        {value ? format(new Date(value), "MMM dd") : "Select"}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0">
                    <Calendar
                        mode="single"
                        selected={value ? new Date(value) : undefined}
                        onSelect={(date) => onChange(date ? format(date, "yyyy-MM-dd") : "")}
                        initialFocus
                    />
                </PopoverContent>
            </Popover>
        </div>
    )

    // Results Summary Component
    const ResultsSummary = () => {
        const startIndex = totalInvoices === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1
        const endIndex = Math.min(currentPage * itemsPerPage, totalInvoices)

        return (
            <div className="flex items-center justify-between text-xs text-muted-foreground py-2 border-t m-4">
                <span>
                    Showing {startIndex}-{endIndex} of {totalInvoices} invoices
                </span>
                <div className="flex items-center gap-3">
                    {(searchTerm || statusFilter !== "all" || paymentStatusFilter !== "all" || customerFilter !== "all" || salesPersonFilter !== "all" || dateFromFilter || dateToFilter) && (
                        <span className="flex items-center">
                            <Filter className="mr-1 h-3 w-3" />
                            Filters active
                        </span>
                    )}
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleExportExcel("all")}
                        disabled={exporting || totalInvoices === 0}
                        className="h-6 px-2 text-xs text-green-700 hover:text-green-800 hover:bg-green-50"
                        title="Export all matching invoices to Excel"
                    >
                        <FileSpreadsheet className="mr-1 h-3.5 w-3.5 text-green-600" />
                        Export ({totalInvoices})
                    </Button>
                </div>
            </div>
        )
    }

    // Pagination Component
    const PaginationControls = () => {
        const totalPages = getTotalPages()

        if (totalPages <= 1) return null

        const getVisiblePages = () => {
            const delta = 2
            const range = []
            const rangeWithDots = []

            for (let i = Math.max(2, currentPage - delta); i <= Math.min(totalPages - 1, currentPage + delta); i++) {
                range.push(i)
            }

            if (currentPage - delta > 2) {
                rangeWithDots.push(1, '...')
            } else {
                rangeWithDots.push(1)
            }

            rangeWithDots.push(...range)

            if (currentPage + delta < totalPages - 1) {
                rangeWithDots.push('...', totalPages)
            } else {
                rangeWithDots.push(totalPages)
            }

            return rangeWithDots
        }

        return (
            <div className="flex items-center justify-between py-4">
                <div className="flex items-center space-x-2">
                    <span className="text-sm text-gray-700">Show</span>
                    <Select value={itemsPerPage.toString()} onValueChange={handleItemsPerPageChange}>
                        <SelectTrigger className="w-20 h-8">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="5">5</SelectItem>
                            <SelectItem value="10">10</SelectItem>
                            <SelectItem value="25">25</SelectItem>
                            <SelectItem value="50">50</SelectItem>
                            <SelectItem value="100">100</SelectItem>
                        </SelectContent>
                    </Select>
                    <span className="text-sm text-gray-700">entries</span>
                </div>

                <div className="flex items-center space-x-1">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePageChange(1)}
                        disabled={currentPage === 1}
                        className="h-8 w-8 p-0"
                    >
                        {'<<'}
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePageChange(currentPage - 1)}
                        disabled={currentPage === 1}
                        className="h-8 w-8 p-0"
                    >
                        {'<'}
                    </Button>

                    {getVisiblePages().map((page, index) => (
                        <Button
                            key={index}
                            variant={page === currentPage ? "default" : "outline"}
                            size="sm"
                            onClick={() => typeof page === 'number' && handlePageChange(page)}
                            disabled={typeof page !== 'number'}
                            className="h-8 w-8 p-0"
                        >
                            {page}
                        </Button>
                    ))}

                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePageChange(currentPage + 1)}
                        disabled={currentPage === totalPages}
                        className="h-8 w-8 p-0"
                    >
                        {'>'}
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handlePageChange(totalPages)}
                        disabled={currentPage === totalPages}
                        className="h-8 w-8 p-0"
                    >
                        {'>>'}
                    </Button>
                </div>
            </div>
        )
    }

    // loadData is now split into fetchInvoices() + loadLookups() above
    const loadData = () => {
        fetchInvoices()
        loadLookups()
    }

    const handleEdit = (invoice: Invoice) => {
        setEditingInvoice(invoice)
        setFormData({
            DeliveryOrder: invoice.DeliveryOrder,
            SalesOrder: invoice.SalesOrder,
            invoiceNumber: invoice.invoiceNumber,
            customerId: invoice.customerId,
            salesOrderId: invoice.salesOrderId,
            deliveryOrderId: invoice.deliveryOrderId,
            invoiceDate: invoice.invoiceDate,
            items: invoice.items,
        })
        setIsDialogOpen(true)
    }

    const handleView = (invoice: Invoice) => {
        setViewingInvoice(invoice)
        setIsViewDialogOpen(true)
    }

    const handleDelete = async (id: number) => {
        if (confirm("Are you sure you want to delete this invoice?")) {
            try {
                await invoicesApi.remove(id)
                toast({
                    title: "Invoice deleted successfully",
                    description: "Invoice deleted successfully.",
                });
                loadData()
            } catch (error) {
                console.error("Failed to delete invoice:", error)
                toast({
                    title: "Error",
                    description: "Failed to delete invoice.",
                    variant: "destructive"
                });
            }
        }
    }

    const handleApproveReject = async (id: number, status: "Approved" | "Rejected") => {
        try {
            await invoicesApi.approveReject(id, { status })
            toast({
                title: "Success",
                description: `Invoice ${status.toLowerCase()} successfully.`
            });
            loadData()
        } catch (error) {
            console.error(`Failed to ${status.toLowerCase()} invoice:`, error)
            toast({
                title: `Failed to ${status.toLowerCase()} invoice.`,
                description: error instanceof Error ? error.message : "An unexpected error occurred.",
                variant: "destructive"
            });
        }
    }

    const handleCancelInvoice = async (id: number) => {
        try {
            await invoicesApi.cancel(id, cancelReason)
            toast({
                title: "Success",
                description: "Invoice cancelled successfully. Stocks have been reversed."
            })
            setCancelReason("")
            loadData()
        } catch (error) {
            console.error("Failed to cancel invoice:", error)
            toast({
                title: "Failed to Cancel Invoice",
                description: error instanceof Error ? error.message : "An unexpected error occurred.",
                variant: "destructive"
            })
        }
    }

    const printInvoice = (invoice: Invoice) => {
        const doc = new jsPDF()
        const pageWidth = doc.internal.pageSize.width
        const pageHeight = doc.internal.pageSize.height
        const margin = 15

        // Helper: Right align text
        const rightText = (text: string, y: number, x: number = pageWidth - margin, options: any = {}) => {
            doc.text(text, x, y, { align: "right", ...options })
        }

        // Calculations
        const taxAmount = Number(invoice.taxAmount || 0)
        const totalAmount = invoice.totalAmount || ((Number(invoice.subTotal) || 0) + (invoice.isTaxInvoice ? taxAmount : 0))
        const paidAmount = invoice.paidAmount || 0
        const setoffAmount = invoice.setoffAmount || 0
        const dueAmount = totalAmount - paidAmount - setoffAmount
        let nonTaxSubTotal = 0;

        invoice.items.forEach((item) => {
            const amount = invoice.isTaxInvoice ? Number(item.total) : (Number(item.discountedAmount) * Number(item.qty))
            if (!invoice.isTaxInvoice) {
                nonTaxSubTotal += amount
            }
        });
        const subtotal = invoice.isTaxInvoice ? Number(invoice.subTotal) : nonTaxSubTotal

        let yPos = 20

        // 1. Header Section
        // Logo
        try {
            // Using the logo from the public assets folder
            doc.setFillColor(253, 203, 88) // Yellowish circle
            doc.circle(margin + 15, yPos + 5, 15, "F")
            doc.addImage("/assets/fruit_easy_logo.png", "PNG", margin, yPos - 10, 30, 30)

        } catch (e) {
            console.error("Failed to add logo to PDF:", e)
            doc.setFillColor(253, 203, 88) // Yellowish circle
            doc.circle(margin + 15, yPos + 5, 15, "F")
            doc.setTextColor(255, 255, 255)
            doc.setFontSize(16)
            doc.setFont("helvetica", "bold")
            doc.text("fe", margin + 10, yPos + 2)
            doc.setFontSize(8)
            doc.text("FRUIT", margin + 8, yPos + 6)
            doc.text("eazy", margin + 9, yPos + 10)
        }

        // Right Header
        const title = invoice.isTaxInvoice ? "TAX Invoice" : "Tax Invoice"
        doc.setFont("helvetica", "normal")
        doc.setFontSize(26)
        doc.setTextColor(0, 0, 0)
        rightText(title, yPos)

        yPos += 8
        doc.setFontSize(10)
        doc.setFont("helvetica", "bold")
        rightText(`# ${invoice.invoiceNumber || "-"}`, yPos)

        yPos += 12
        doc.setFontSize(10)
        doc.setFont("helvetica", "normal")
        doc.setTextColor(100, 100, 100)
        rightText("Balance Due", yPos)

        yPos += 6
        doc.setFontSize(14)
        doc.setFont("helvetica", "bold")
        doc.setTextColor(0, 0, 0)
        rightText(`LKR${dueAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, yPos)

        // Company Details (Left)
        yPos = 50
        doc.setTextColor(0, 0, 0)
        doc.setFontSize(10)
        doc.setFont("helvetica", "bold")
        doc.text("Fruit Eazy", margin, yPos)

        yPos += 5
        doc.setFontSize(9)
        doc.setFont("helvetica", "normal")
        doc.setTextColor(80, 80, 80)
        doc.text("No. 358,", margin, yPos)
        yPos += 4
        doc.text("Jana Jaya City Mall,", margin, yPos)
        yPos += 4
        doc.text("Rajagiriya Western Province", margin, yPos)
        yPos += 4
        doc.text("SriLanka", margin, yPos)
        yPos += 4
        doc.text("0744118869", margin, yPos)
        yPos += 4
        doc.text("office@ceyloncarb.com", margin, yPos)

        yPos += 10

        // 2. Bill To & Info Section
        const billToY = yPos

        // Bill To
        doc.setFontSize(10)
        doc.setFont("helvetica", "bold")
        doc.setTextColor(0, 0, 0)
        doc.text("Bill To", margin, yPos)

        let leftY = yPos + 5
        if (invoice.customer) {
            doc.setFontSize(9)
            doc.setFont("helvetica", "bold")
            doc.text(invoice.customer.name, margin, leftY)
            leftY += 5

            doc.setFont("helvetica", "normal")
            const addressLines = doc.splitTextToSize(invoice.customer.address || "", 80)
            doc.text(addressLines, margin, leftY)
            leftY += (addressLines.length * 5)

            if (invoice.customer.contactNumber) {
                doc.text(invoice.customer.contactNumber, margin, leftY)
            }
        }

        // Info Details (Right)
        let rightY = billToY
        const labelX = pageWidth - margin - 40
        const valueX = pageWidth - margin

        doc.setFontSize(9)
        doc.setFont("helvetica", "normal")
        doc.setTextColor(80, 80, 80)

        const invoiceDate = format(new Date(invoice.invoiceDate), "dd MMM yyyy")
        const terms = invoice.customer?.creditPeriod ? `${invoice.customer.creditPeriod} Days` : "Custom"
        const dueDate = format(addDays(new Date(invoice.DeliveryOrder?.deliveryDate || invoice.invoiceDate), Number(invoice.customer?.creditPeriod || 0)), "dd MMM yyyy")
        const supplierTin = "108199873 - 7000"

        doc.text("Invoice Date :", labelX, rightY, { align: "right" })
        rightText(invoiceDate, rightY, valueX)

        rightY += 6
        doc.text("Terms :", labelX, rightY, { align: "right" })
        rightText(terms, rightY, valueX)

        rightY += 6
        doc.text("Due Date :", labelX, rightY, { align: "right" })
        rightText(dueDate, rightY, valueX)

        rightY += 6
        doc.text("Supplier TIN :", labelX, rightY, { align: "right" })
        rightText(supplierTin, rightY, valueX)

        yPos = Math.max(leftY, rightY) + 8

        // 3. Table Header
        doc.setFillColor(60, 60, 60)
        doc.rect(margin, yPos, pageWidth - (margin * 2), 8, 'F')

        const cols = [
            { label: "#", x: margin + 5, align: "center" },
            { label: "Item & Description", x: margin + 15, align: "left" },
            { label: "Qty", x: pageWidth - margin - 50, align: "right" },
            { label: "Rate", x: pageWidth - margin - 25, align: "right" },
            { label: "Amount", x: pageWidth - margin - 5, align: "right" },
        ]

        doc.setFontSize(9)
        doc.setFont("helvetica", "normal")
        doc.setTextColor(255, 255, 255)

        cols.forEach(c => {
            doc.text(c.label, c.x, yPos + 5, { align: c.align as "left" | "right" | "center" })
        })

        yPos += 12
        doc.setTextColor(0, 0, 0)

        // 4. Table Rows
        invoice.items.forEach((item, index) => {
            const itemName = item.item?.name || "Unknown Item"
            const qty = Number(item.qty || 0)
            const price = invoice.isTaxInvoice ? item.excludingTaxAmount : item.discountedAmount
            const amount = invoice.isTaxInvoice ? Number(item.total) : (Number(item.discountedAmount) * Number(item.qty))

            doc.setFontSize(9)
            doc.setFont("helvetica", "normal")

            // Index
            doc.text((index + 1).toString(), cols[0].x, yPos, { align: "center" })

            // Item description
            const itemLines = doc.splitTextToSize(itemName, 90)
            doc.text(itemLines[0], cols[1].x, yPos)

            // Qty
            const freeQtyText = Number(item.freeQty || 0) > 0 ? ` (+${item.freeQty} Free)` : "";
            doc.text(qty.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " pcs" + freeQtyText, cols[2].x, yPos, { align: "right" })

            // Rate and Amount
            doc.setFontSize(9)
            doc.setTextColor(0, 0, 0)
            doc.text(Number(price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cols[3].x, yPos, { align: "right" })
            doc.text(Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cols[4].x, yPos, { align: "right" })

            yPos += 2

            // Light gray line
            doc.setDrawColor(220, 220, 220)
            doc.line(margin, yPos, pageWidth - margin, yPos)
            yPos += 4

            if (yPos > pageHeight - 60) {
                doc.addPage()
                yPos = 20
            }
        })

        // 5. Totals Section
        yPos += 4
        const totalLabelX = pageWidth - margin - 40
        const totalValueX = pageWidth - margin

        doc.setFontSize(9)
        doc.setFont("helvetica", "normal")
        doc.setTextColor(0, 0, 0)

        // Sub Total
        doc.text("Sub Total", totalLabelX, yPos, { align: "right" })
        rightText(subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), yPos, totalValueX)

        // Tax Amount (shown when isTaxInvoice is true)
        if (invoice.isTaxInvoice) {
            yPos += 5
            const taxRateVal = Number(invoice.taxRate || 0)
            const taxLabel = taxRateVal > 0 ? `Tax (${taxRateVal}%)` : "Tax"
            doc.text(taxLabel, totalLabelX, yPos, { align: "right" })
            rightText(taxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), yPos, totalValueX)
        }
        yPos += 6

        // Total
        doc.setFont("helvetica", "bold")
        doc.text("Total", totalLabelX, yPos, { align: "right" })
        rightText(`LKR${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, yPos, totalValueX)
        yPos += 5

        // Balance Due Box
        doc.setFillColor(240, 240, 240)
        doc.rect(pageWidth - margin - 90, yPos, 90, 10, 'F')

        yPos += 6.5
        doc.setFontSize(10)
        doc.text("Balance Due", totalLabelX, yPos, { align: "right" })
        rightText(`LKR${dueAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, yPos, totalValueX)

        yPos += 15

        // 6. Notes & Bank Details
        const bottomSectionY = yPos
        doc.setFontSize(9)
        doc.setFont("helvetica", "bold")
        doc.setTextColor(0, 0, 0)
        doc.text("Notes", margin, bottomSectionY)

        let notesY = bottomSectionY + 6
        doc.setFont("helvetica", "normal")
        doc.setTextColor(80, 80, 80)
        doc.text("- Goods must be checked at the time of delivery.", margin, notesY)
        notesY += 6
        doc.text("- Cash payments need to be handed over to the representative by signing the invoice under the \"PAID\" rubber seal.", margin, notesY)

        notesY += 8
        doc.setFont("helvetica", "bold")
        doc.setTextColor(0, 0, 0)
        doc.text("Bank Details", margin, notesY)

        notesY += 6
        doc.setFont("helvetica", "normal")
        doc.setTextColor(80, 80, 80)
        doc.text("Account Name : Ceylon Carb Private Limited", margin, notesY)
        notesY += 5
        doc.text("Bank : National Development Bank (NDB)", margin, notesY)
        notesY += 5
        doc.text("Bank Branch : Kohuwela", margin, notesY)
        notesY += 5
        doc.text("Account Number : 111000305711", margin, notesY)

        // Footer line
        doc.setDrawColor(220, 220, 220)
        doc.line(margin, pageHeight - 15, pageWidth - margin, pageHeight - 15)

        doc.save(`Invoice-${invoice.invoiceNumber}.pdf`)
        toast({
            title: "Success",
            description: "Invoice PDF generated successfully."
        })
    }

    const addItem = () => {
        setFormData({
            ...formData,
            items: [...formData.items, { itemId: 0, qty: 0, price: 0, code: "" }],
        })
    }

    const updateItem = (index: number, field: keyof InvoiceItem, value: any) => {
        const updatedItems = [...formData.items]
        updatedItems[index] = { ...updatedItems[index], [field]: value }
        setFormData({ ...formData, items: updatedItems })
    }

    const removeItem = (index: number) => {
        setFormData({
            ...formData,
            items: formData.items.filter((_, i) => i !== index),
        })
    }

    const resetForm = () => {
        setFormData(initialFormData)
        setEditingInvoice(null)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()

        // Validation
        const errors = []
        if (!formData.customerId) errors.push("Customer is required")
        if (!formData.invoiceDate) errors.push("Invoice date is required")
        if (formData.items.length === 0) errors.push("At least one item is required")

        // Validate items
        formData.items.forEach((item, index) => {
            if (!item.itemId) errors.push(`Item ${index + 1}: Please select an item`)
            if (!item.qty || item.qty <= 0) errors.push(`Item ${index + 1}: Quantity must be greater than 0`)
            if (!item.price || item.price <= 0) errors.push(`Item ${index + 1}: Price must be greater than 0`)
        })

        if (errors.length > 0) {
            toast({
                title: "Error",
                description: `Please fix the following errors:\n${errors.join('\n')}`,
                variant: "destructive"
            })
            return
        }

        setIsSubmitting(true)
        try {
            const payload: CreateInvoiceRequest | UpdateInvoiceRequest = {
                invoiceNumber: formData.invoiceNumber,
                customerId: formData.customerId,
                salesOrderId: formData.salesOrderId,
                deliveryOrderId: formData.deliveryOrderId,
                invoiceDate: formData.invoiceDate,
                items: formData.items,
            }

            if (editingInvoice) {
                await invoicesApi.update(editingInvoice.id!, payload as UpdateInvoiceRequest)
                toast({
                    title: "Success",
                    description: "Invoice updated successfully."
                })
            } else {
                await invoicesApi.create(payload as CreateInvoiceRequest)
                toast({
                    title: "Success",
                    description: "Invoice created successfully."
                })
            }

            setIsDialogOpen(false)
            resetForm()
            loadData()
        } catch (error) {
            console.error("Failed to save invoice:", error)
            toast({
                title: "Error",
                description: "Failed to save invoice",
                variant: "destructive"
            })
        } finally {
            setIsSubmitting(false)
        }
    }

    const getTotalAmount = () => {
        return formData.items.reduce((total, item) => total + (item.qty * item.price), 0)
    }

    const getStatusBadge = (status: string) => {
        switch (status) {
            case "Pending":
                return (
                    <Badge variant="secondary" className="bg-gray-100 text-gray-800">
                        Pending
                    </Badge>
                )
            case "Approved":
                return (
                    <Badge variant="secondary" className="bg-green-100 text-green-800">
                        Approved
                    </Badge>
                )
            case "Dispatched":
                return (
                    <Badge variant="secondary" className="bg-indigo-100 text-indigo-800">
                        Dispatched
                    </Badge>
                )
            case "Scheduled":
                return (
                    <Badge variant="secondary" className="bg-blue-100 text-blue-800">
                        Scheduled
                    </Badge>
                )
            case "In Transit":
                return (
                    <Badge variant="secondary" className="bg-yellow-100 text-yellow-800">
                        In Transit
                    </Badge>
                )
            case "Finalized":
                return (
                    <Badge variant="secondary" className="bg-purple-100 text-purple-800">
                        Finalized
                    </Badge>
                )
            case "Delivered":
                return (
                    <Badge variant="default" className="bg-green-600 text-white">
                        Delivered
                    </Badge>
                )
            case "Failed":
                return <Badge variant="destructive">Failed</Badge>
            default:
                return <Badge variant="outline">{status}</Badge>
        }
    }

    const getPaymentStatusBadge = (invoice: Invoice) => {
        if (invoice.status === "Cancelled") {
            return (
                <Badge variant="outline" className="bg-gray-100 text-gray-500 border-gray-300">
                    Cancelled
                </Badge>
            )
        }

        const total = invoice.totalAmount || 0
        const settled = (invoice.paidAmount || 0) + (invoice.setoffAmount || 0)
        const due = total - settled

        if (total > 0 && due <= 0.01) {
            return (
                <Badge variant="secondary" className="bg-green-100 text-green-800 border-green-200">
                    Paid
                </Badge>
            )
        }

        if (settled > 0.01) {
            return (
                <Badge variant="secondary" className="bg-amber-100 text-amber-800 border-amber-200">
                    Partially Paid
                </Badge>
            )
        }

        return (
            <Badge variant="secondary" className="bg-red-100 text-red-800 border-red-200">
                Unpaid
            </Badge>
        )
    }

    // if (loading) {
    //     return <ERPLayout><InvoicesLoading /></ERPLayout>
    // }

    return (
        <ERPLayout>
            <div className="p-2">
                <div className="flex justify-between items-center mb-2">
                    <div>
                        <h1 className="text-3xl font-bold">Invoices</h1>
                        <p className="text-gray-600">Manage customer invoices</p>
                    </div>
                    <div className="flex items-center space-x-2">
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="outline"
                                    disabled={exporting || (totalInvoices === 0 && invoices.length === 0)}
                                    className="border-green-600 text-green-700 hover:bg-green-50 hover:text-green-800"
                                >
                                    {exporting ? (
                                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                    ) : (
                                        <FileSpreadsheet className="h-4 w-4 mr-2 text-green-600" />
                                    )}
                                    {exporting ? "Exporting..." : "Export Excel"}
                                    <ChevronDown className="ml-1.5 h-3.5 w-3.5 opacity-70" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                                <DropdownMenuItem
                                    onClick={() => handleExportExcel("all")}
                                    disabled={exporting || totalInvoices === 0}
                                    className="cursor-pointer"
                                >
                                    <FileSpreadsheet className="mr-2 h-4 w-4 text-green-600" />
                                    <div>
                                        <div className="font-medium">All Matching Invoices</div>
                                        <div className="text-xs text-muted-foreground">
                                            {totalInvoices} invoice{totalInvoices === 1 ? '' : 's'}
                                        </div>
                                    </div>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onClick={() => handleExportExcel("current")}
                                    disabled={exporting || invoices.length === 0}
                                    className="cursor-pointer"
                                >
                                    <FileSpreadsheet className="mr-2 h-4 w-4 text-blue-600" />
                                    <div>
                                        <div className="font-medium">Current Page Only</div>
                                        <div className="text-xs text-muted-foreground">
                                            {invoices.length} invoice{invoices.length === 1 ? '' : 's'} (Page {currentPage})
                                        </div>
                                    </div>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>

                        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                            <DialogTrigger asChild>
                                {/* <Button
                                onClick={() => {
                                    resetForm()
                                    // generateInvoiceNumber()
                                }}
                            >
                                <Plus className="mr-2 h-4 w-4" />
                                Create Invoice
                            </Button> */}
                            </DialogTrigger>
                            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
                                <DialogHeader>
                                    <DialogTitle>
                                        {editingInvoice ? "Edit Invoice" : "Create New Invoice"}
                                    </DialogTitle>
                                    <DialogDescription>
                                        {editingInvoice ? "Update invoice details" : "Create a new invoice for a customer"}
                                    </DialogDescription>
                                </DialogHeader>
                                <form onSubmit={handleSubmit} className="space-y-6">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label htmlFor="invoiceDate">Invoice Date *</Label>
                                            <Popover>
                                                <PopoverTrigger asChild>
                                                    <Button
                                                        variant="outline"
                                                        className={cn(
                                                            "w-full justify-start text-left font-normal",
                                                            !formData.invoiceDate && "text-muted-foreground border-red-300"
                                                        )}
                                                    >
                                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                                        {formData.invoiceDate ? (
                                                            format(new Date(formData.invoiceDate), "PPP")
                                                        ) : (
                                                            <span>Pick a date</span>
                                                        )}
                                                    </Button>
                                                </PopoverTrigger>
                                                <PopoverContent className="w-auto p-0">
                                                    <Calendar
                                                        mode="single"
                                                        selected={formData.invoiceDate ? new Date(formData.invoiceDate) : undefined}
                                                        onSelect={(date) =>
                                                            setFormData({
                                                                ...formData,
                                                                invoiceDate: date ? format(date, "yyyy-MM-dd") : "",
                                                            })
                                                        }
                                                        initialFocus
                                                    />
                                                </PopoverContent>
                                            </Popover>
                                        </div>

                                        <div className="space-y-2">
                                            <Label htmlFor="customer">Customer *</Label>
                                            <Select
                                                value={formData.customerId?.toString() || ""}
                                                onValueChange={(value) => setFormData({ ...formData, customerId: parseInt(value) })}
                                            >
                                                <SelectTrigger className={!formData.customerId ? "border-red-300" : ""}>
                                                    <SelectValue placeholder="Select customer" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {customers.map((customer) => (
                                                        <SelectItem key={customer.id} value={customer.id.toString()}>
                                                            {customer.name}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-2">
                                            <Label htmlFor="salesOrder">Sales Order (Optional)</Label>
                                            <Select
                                                value={formData.salesOrderId?.toString() || ""}
                                                onValueChange={(value) =>
                                                    setFormData({
                                                        ...formData,
                                                        salesOrderId: value ? parseInt(value) : undefined
                                                    })
                                                }
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select sales order" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {/* <SelectItem value="">No Sales Order</SelectItem> */}
                                                    {/* {salesOrders.map((order) => (
                                                    <SelectItem key={order.id} value={order.id.toString()}>
                                                        {order.orderNumber}
                                                    </SelectItem>
                                                ))} */}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-2">
                                            <Label htmlFor="deliveryOrder">Delivery Order (Optional)</Label>
                                            <Select
                                                value={formData.deliveryOrderId?.toString() || ""}
                                                onValueChange={(value) =>
                                                    setFormData({
                                                        ...formData,
                                                        deliveryOrderId: value ? parseInt(value) : undefined
                                                    })
                                                }
                                            >
                                                <SelectTrigger>
                                                    <SelectValue placeholder="Select delivery order" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {/* <SelectItem value="">No Delivery Order</SelectItem> */}
                                                    {/* {deliveryOrders.map((order) => (
                                                    <SelectItem key={order.id} value={order.id.toString()}>
                                                        {order.orderNumber || `DO-${order.id}`}
                                                    </SelectItem>
                                                ))} */}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <div className="flex justify-between items-center">
                                            <Label>Items *</Label>
                                            <Button type="button" variant="outline" onClick={addItem}>
                                                <Plus className="mr-2 h-4 w-4" />
                                                Add Item
                                            </Button>
                                        </div>

                                        {formData.items.length > 0 && (
                                            <div className="border rounded-lg">
                                                <Table>
                                                    <TableHeader>
                                                        <TableRow>
                                                            <TableHead>Item</TableHead>
                                                            <TableHead>Quantity (Box)</TableHead>
                                                            <TableHead>Price (LKR)</TableHead>
                                                            <TableHead>Total (LKR)</TableHead>
                                                            <TableHead>Actions</TableHead>
                                                        </TableRow>
                                                    </TableHeader>
                                                    <TableBody>
                                                        {formData.items.map((item, index) => (
                                                            <TableRow key={index}>
                                                                <TableCell>
                                                                    <Select
                                                                        value={item.itemId.toString()}
                                                                        onValueChange={(value) => updateItem(index, "itemId", parseInt(value))}
                                                                    >
                                                                        <SelectTrigger className="w-[200px]">
                                                                            <SelectValue placeholder="Select item" />
                                                                        </SelectTrigger>
                                                                        <SelectContent>
                                                                            {items.map((availableItem) => (
                                                                                <SelectItem key={availableItem.id} value={availableItem.id.toString()}>
                                                                                    {availableItem.name}
                                                                                </SelectItem>
                                                                            ))}
                                                                        </SelectContent>
                                                                    </Select>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <Input
                                                                        type="number"
                                                                        value={item.qty}
                                                                        onChange={(e) => updateItem(index, "qty", parseFloat(e.target.value) || 0)}
                                                                        className="w-24"
                                                                    />
                                                                </TableCell>
                                                                <TableCell>
                                                                    <Input
                                                                        type="number"
                                                                        step="0.01"
                                                                        value={item.price}
                                                                        onChange={(e) => updateItem(index, "price", parseFloat(e.target.value) || 0)}
                                                                        className="w-28"
                                                                    />
                                                                </TableCell>
                                                                <TableCell>
                                                                    <span className="font-medium">
                                                                        LKR {(item.qty * item.price).toFixed(2)}
                                                                    </span>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <Button
                                                                        type="button"
                                                                        variant="outline"
                                                                        size="sm"
                                                                        onClick={() => removeItem(index)}
                                                                    >
                                                                        <Trash2 className="h-4 w-4" />
                                                                    </Button>
                                                                </TableCell>
                                                            </TableRow>
                                                        ))}
                                                        <TableRow>
                                                            <TableCell colSpan={4} className="text-right font-semibold">
                                                                Total Amount:
                                                            </TableCell>
                                                            <TableCell className="font-bold">
                                                                LKR {getTotalAmount().toFixed(2)}
                                                            </TableCell>
                                                            <TableCell></TableCell>
                                                        </TableRow>
                                                    </TableBody>
                                                </Table>
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex justify-end space-x-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => {
                                                setIsDialogOpen(false)
                                                resetForm()
                                            }}
                                        >
                                            Cancel
                                        </Button>
                                        <Button type="submit" disabled={isSubmitting}>
                                            {isSubmitting ? "Saving..." : editingInvoice ? "Update" : "Create"}
                                        </Button>
                                    </div>
                                </form>
                            </DialogContent>
                        </Dialog>
                    </div>
                </div>

                {/* View Invoice Dialog */}
                <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
                    <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto p-3.5 gap-2">
                        <DialogHeader className="pb-2 border-b space-y-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <DialogTitle className="text-base font-bold tracking-tight">
                                        Invoice {viewingInvoice?.invoiceNumber}
                                    </DialogTitle>
                                    {viewingInvoice && (
                                        <>
                                            <Badge
                                                variant="outline"
                                                className={cn(
                                                    "text-[10px] px-1.5 py-0 h-5 font-medium",
                                                    viewingInvoice.status === "Approved"
                                                        ? "bg-green-50 text-green-700 border-green-200"
                                                        : viewingInvoice.status === "Cancelled" || viewingInvoice.status === "Rejected"
                                                            ? "bg-red-50 text-red-700 border-red-200"
                                                            : "bg-amber-50 text-amber-700 border-amber-200"
                                                )}
                                            >
                                                {viewingInvoice.status || "Pending"}
                                            </Badge>
                                            <Badge
                                                variant="outline"
                                                className={cn(
                                                    "text-[10px] px-1.5 py-0 h-5 font-medium",
                                                    viewingInvoice.isTaxInvoice
                                                        ? "bg-blue-50 text-blue-700 border-blue-200"
                                                        : "bg-slate-50 text-slate-600 border-slate-200"
                                                )}
                                            >
                                                {viewingInvoice.isTaxInvoice
                                                    ? `Tax Invoice${Number(viewingInvoice.taxRate || 0) > 0 ? ` (${Number(viewingInvoice.taxRate)}%)` : ""}`
                                                    : "Regular"}
                                            </Badge>
                                        </>
                                    )}
                                </div>
                                {viewingInvoice?.invoiceDate && (
                                    <span className="text-[11px] text-muted-foreground font-medium">
                                        {format(new Date(viewingInvoice.invoiceDate), "dd MMM yyyy")}
                                    </span>
                                )}
                            </div>
                        </DialogHeader>

                        {viewingInvoice && (
                            <div className="space-y-2.5 text-xs">
                                {/* Cancellation Alert with Reason */}
                                {viewingInvoice.status === "Cancelled" && (
                                    <div className="bg-red-50 border border-red-200 text-red-800 px-2.5 py-1.5 rounded-md text-xs flex items-center gap-2 flex-wrap">
                                        <span className="font-semibold flex items-center gap-1 shrink-0">
                                            <XCircle className="h-3.5 w-3.5 text-red-600" />
                                            Cancelled
                                        </span>
                                        {viewingInvoice.cancelReason && (
                                            <span className="text-red-700">
                                                <span className="font-medium text-red-900">Reason:</span> {viewingInvoice.cancelReason}
                                            </span>
                                        )}
                                    </div>
                                )}

                                {/* Invoice Header Metadata Strip */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-x-3 gap-y-1.5 bg-slate-50 border border-slate-200/80 px-2.5 py-2 rounded-md">
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Invoice No.</div>
                                        <div className="text-xs font-semibold text-slate-900 truncate">{viewingInvoice.invoiceNumber}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Date</div>
                                        <div className="text-xs font-medium">{format(new Date(viewingInvoice.invoiceDate), "dd MMM yyyy")}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Sales Order</div>
                                        <div className="text-xs font-medium truncate">
                                            {viewingInvoice.SalesOrder?.orderNumber ||
                                                (viewingInvoice.salesOrderId ? `${viewingInvoice.SalesOrder?.orderNumber || "-"}` : "-")}
                                        </div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Delivery Order</div>
                                        <div className="text-xs font-medium truncate">{viewingInvoice.DeliveryOrder?.doNumber || "-"}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">PO Number</div>
                                        <div className="text-xs font-medium truncate">{viewingInvoice.SalesOrder?.poNumber || "-"}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Type</div>
                                        <div className="text-xs font-medium truncate">{viewingInvoice.isTaxInvoice ? "Tax Invoice" : "Regular Invoice"}</div>
                                    </div>
                                </div>

                                {/* Customer & Sales Person Compact Row */}
                                {(viewingInvoice.customer || viewingInvoice.SalesPerson) && (
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                                        {viewingInvoice.customer && (
                                            <div className={cn(
                                                "border border-blue-200/70 rounded-md px-2.5 py-1.5 bg-blue-50/60",
                                                viewingInvoice.SalesPerson ? "md:col-span-2" : "md:col-span-3"
                                            )}>
                                                <div className="flex items-center justify-between gap-2 mb-1">
                                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-800">Customer</span>
                                                    {viewingInvoice.customer.taxNumber && (
                                                        <span className="text-[10px] font-mono bg-white/80 text-blue-800 border border-blue-200 px-1.5 py-0 rounded">
                                                            TIN: {viewingInvoice.customer.taxNumber}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="font-semibold text-xs text-slate-900 leading-tight">{viewingInvoice.customer.name}</div>
                                                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                                                    {viewingInvoice.customer.contactNumber && <span>{viewingInvoice.customer.contactNumber}</span>}
                                                    {viewingInvoice.customer.contactNumber && viewingInvoice.customer.address && <span className="text-slate-300">•</span>}
                                                    {viewingInvoice.customer.address && <span className="truncate">{viewingInvoice.customer.address}</span>}
                                                </div>
                                            </div>
                                        )}
                                        {viewingInvoice.SalesPerson && (
                                            <div className="border border-amber-200/70 rounded-md px-2.5 py-1.5 bg-amber-50/60">
                                                <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 mb-1">Sales Person</div>
                                                <div className="font-semibold text-xs text-slate-900 leading-tight">{viewingInvoice.SalesPerson.fullName || "N/A"}</div>
                                                <div className="text-[11px] text-slate-600 mt-0.5">{viewingInvoice.SalesPerson.mobile || "N/A"}</div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Items Table - Compact */}
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                            Items ({viewingInvoice.items.length})
                                        </span>
                                    </div>
                                    <div className="border rounded-md overflow-hidden">
                                        <div className="max-h-[260px] overflow-y-auto">
                                            <Table className="text-[11px]">
                                                <TableHeader className="sticky top-0 z-10 bg-slate-100">
                                                    <TableRow className="h-7 hover:bg-slate-100">
                                                        <TableHead className="py-1 px-2 text-[11px] h-7">Item</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7">Code</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Qty</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Price</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Discount</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Disc. Price</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Excl. Tax</TableHead>
                                                        <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Total</TableHead>
                                                    </TableRow>
                                                </TableHeader>
                                                <TableBody>
                                                    {viewingInvoice.items.map((item, index) => {
                                                        const unitPrice = item.price;
                                                        const discountAmount = unitPrice * ((item.discount || 0) / 100);

                                                        return (
                                                            <TableRow key={index} className="hover:bg-slate-50/80">
                                                                <TableCell className="py-1 px-2 font-medium text-slate-900">
                                                                    {item.item?.name}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2">
                                                                    {item.code ? (
                                                                        <span className="bg-blue-50 text-blue-700 border border-blue-200/70 px-1 py-0 rounded font-mono text-[10px]">
                                                                            {item.code}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-muted-foreground">-</span>
                                                                    )}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                                                    <span>{item.qty} {item.item?.unit}</span>
                                                                    {Number(item.freeQty || 0) > 0 && (
                                                                        <span className="ml-1 text-purple-700 font-semibold text-[10px]">(+{item.freeQty}F)</span>
                                                                    )}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                                                    {Number(item.price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                                                    {item.discount && item.discount > 0 ? (
                                                                        <span className="text-red-600">
                                                                            {item.discount}% <span className="text-[10px] opacity-80">(-{Number(discountAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-muted-foreground">-</span>
                                                                    )}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                                                    {Number(item.discountedAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right tabular-nums whitespace-nowrap">
                                                                    {item.isTaxItem && item.excludingTaxAmount !== null ? (
                                                                        <span className="text-blue-700 font-medium">
                                                                            {Number(item.excludingTaxAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-muted-foreground">-</span>
                                                                    )}
                                                                </TableCell>
                                                                <TableCell className="py-1 px-2 text-right font-semibold tabular-nums whitespace-nowrap text-slate-900">
                                                                    {Number(item.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </TableCell>
                                                            </TableRow>
                                                        );
                                                    })}
                                                </TableBody>
                                            </Table>
                                        </div>
                                    </div>
                                </div>

                                {/* Settlement Details + Totals Compact Row */}
                                <div className="flex flex-col md:flex-row justify-between items-start gap-2.5">
                                    {/* Settlement Details (Left when present) */}
                                    <div className="flex-1 w-full">
                                        {viewingInvoice.ReceiptInvoices && viewingInvoice.ReceiptInvoices.length > 0 && (
                                            <div>
                                                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                                                    Settlements ({viewingInvoice.ReceiptInvoices.length})
                                                </div>
                                                <div className="border rounded-md overflow-hidden bg-slate-50/30">
                                                    <Table className="text-[11px]">
                                                        <TableHeader>
                                                            <TableRow className="bg-slate-100/70 h-7">
                                                                <TableHead className="py-1 px-2 text-[11px] h-7">Receipt No</TableHead>
                                                                <TableHead className="py-1 px-2 text-[11px] h-7">Date</TableHead>
                                                                <TableHead className="py-1 px-2 text-[11px] h-7">Method</TableHead>
                                                                <TableHead className="py-1 px-2 text-[11px] h-7">Set-offs</TableHead>
                                                                <TableHead className="py-1 px-2 text-[11px] h-7 text-right">Applied</TableHead>
                                                            </TableRow>
                                                        </TableHeader>
                                                        <TableBody>
                                                            {viewingInvoice.ReceiptInvoices.map((ri, idx) => (
                                                                <TableRow key={idx} className="bg-white hover:bg-slate-50">
                                                                    <TableCell className="py-1 px-2 font-medium">{ri.receipt?.receiptNo}</TableCell>
                                                                    <TableCell className="py-1 px-2 whitespace-nowrap text-muted-foreground">
                                                                        {ri.receipt?.receiptDate ? format(new Date(ri.receipt.receiptDate), "yyyy-MM-dd") : "-"}
                                                                    </TableCell>
                                                                    <TableCell className="py-1 px-2">
                                                                        {ri.receipt?.receiptPayments && ri.receipt.receiptPayments.length > 0 ? (
                                                                            <div className="flex flex-wrap gap-1">
                                                                                {ri.receipt.receiptPayments.map((p, pidx) => (
                                                                                    <span key={pidx} className="bg-slate-100 text-slate-700 px-1.5 py-0 rounded text-[10px]">
                                                                                        {p.paymentTypeId === 1 ? "Cash" : p.paymentTypeId === 4 ? "Cheque" : "Bank"}
                                                                                    </span>
                                                                                ))}
                                                                            </div>
                                                                        ) : (
                                                                            <span className="text-muted-foreground">-</span>
                                                                        )}
                                                                    </TableCell>
                                                                    <TableCell className="py-1 px-2">
                                                                        {ri.receipt?.creditNoteSetOffs && ri.receipt.creditNoteSetOffs.length > 0 ? (
                                                                            <div className="flex flex-wrap gap-1 text-blue-600">
                                                                                {ri.receipt.creditNoteSetOffs.map((cn, cnidx) => (
                                                                                    <span key={cnidx} className="text-[10px] font-mono">{cn.creditNoteNumber}</span>
                                                                                ))}
                                                                            </div>
                                                                        ) : (
                                                                            <span className="text-muted-foreground">-</span>
                                                                        )}
                                                                    </TableCell>
                                                                    <TableCell className="py-1 px-2 text-right font-semibold text-green-700 tabular-nums whitespace-nowrap">
                                                                        {Number(ri.paidAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    </TableCell>
                                                                </TableRow>
                                                            ))}
                                                        </TableBody>
                                                    </Table>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Compact Totals Card (Right) */}
                                    <div className="w-full md:w-[260px] shrink-0 bg-slate-50/90 border rounded-md px-3 py-2 space-y-1 text-xs tabular-nums">
                                        <div className="flex justify-between text-slate-600">
                                            <span>Subtotal</span>
                                            <span className="font-semibold text-slate-900">
                                                LKR {Number(viewingInvoice.subTotal ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                        {viewingInvoice.taxAmount !== undefined && Number(viewingInvoice.taxAmount) > 0 && (
                                            <div className="flex justify-between text-blue-700">
                                                <span>Tax ({Number(viewingInvoice.taxRate || 0)}%)</span>
                                                <span className="font-semibold">
                                                    +LKR {Number(viewingInvoice.taxAmount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        )}
                                        <div className="flex justify-between font-bold text-sm border-t pt-1 text-slate-900">
                                            <span>Total</span>
                                            <span className="text-green-700">
                                                LKR {Number(viewingInvoice.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                        {(!viewingInvoice.status || viewingInvoice.status === "Approved") && (
                                            <>
                                                <div className="flex justify-between text-amber-700 pt-0.5">
                                                    <span>Paid</span>
                                                    <span className="font-semibold">
                                                        LKR {Number(viewingInvoice.paidAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                                {Number(viewingInvoice.setoffAmount ?? 0) > 0 && (
                                                    <div className="flex justify-between text-amber-700">
                                                        <span>Setoff</span>
                                                        <span className="font-semibold">
                                                            LKR {Number(viewingInvoice.setoffAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                )}
                                                <div className="flex justify-between font-bold text-sm border-t pt-1">
                                                    <span>Balance Due</span>
                                                    <span className="text-red-700">
                                                        LKR {Math.max(0, (viewingInvoice.totalAmount ?? 0) - (viewingInvoice.paidAmount ?? 0) - (viewingInvoice.setoffAmount ?? 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {/* Action Buttons - Compact */}
                                <div className="flex justify-between items-center pt-2 border-t gap-2">
                                    <div>
                                        {viewingInvoice.status === "Approved" && (
                                            <AlertDialog>
                                                <AlertDialogTrigger asChild>
                                                    <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs text-red-600 border-red-300 hover:text-white hover:border-red-700 hover:bg-red-600">
                                                        <XCircle className="mr-1.5 h-3.5 w-3.5" />
                                                        Cancel Invoice
                                                    </Button>
                                                </AlertDialogTrigger>
                                                <AlertDialogContent>
                                                    <AlertDialogHeader>
                                                        <AlertDialogTitle className="text-red-600">Are you sure?</AlertDialogTitle>
                                                        <AlertDialogDescription>
                                                            <br />
                                                            This action cannot be undone. This will permanently cancel the invoice.
                                                            Reason:
                                                            <Textarea
                                                                value={cancelReason}
                                                                onChange={(e) => setCancelReason(e.target.value)}
                                                                placeholder="Enter reason for cancellation..."
                                                                className="w-full mt-2 min-h-[100px]"
                                                            />
                                                        </AlertDialogDescription>
                                                    </AlertDialogHeader>
                                                    <AlertDialogFooter>
                                                        <AlertDialogCancel>No</AlertDialogCancel>
                                                        <AlertDialogAction
                                                            className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                                                            onClick={() => {
                                                                handleCancelInvoice(viewingInvoice.id!)
                                                                setIsViewDialogOpen(false)
                                                            }}>Yes, Cancel</AlertDialogAction>
                                                    </AlertDialogFooter>
                                                </AlertDialogContent>
                                            </AlertDialog>
                                        )}
                                    </div>

                                    <div className="flex gap-1.5">
                                        {(!viewingInvoice.status || viewingInvoice.status === "Pending") && (
                                            <Button
                                                size="sm"
                                                onClick={() => {
                                                    handleApproveReject(viewingInvoice.id!, "Approved")
                                                    setIsViewDialogOpen(false)
                                                }}
                                                className="h-7 px-2.5 text-xs bg-green-600 hover:bg-green-700"
                                            >
                                                <CheckCircle className="mr-1.5 h-3.5 w-3.5" />
                                                Approve
                                            </Button>
                                        )}
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => printInvoice(viewingInvoice)}
                                            className="h-7 px-2.5 text-xs text-purple-700 border-purple-200 hover:bg-purple-50"
                                        >
                                            <Printer className="mr-1.5 h-3.5 w-3.5" />
                                            Print PDF
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setIsViewDialogOpen(false)}
                                        >
                                            Close
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </DialogContent>
                </Dialog>

                <Card>
                    <CardHeader className="pb-3 pt-2">
                        {/* Compact Search and Filter Controls */}
                        <div className="space-y-3">
                            <div className="flex items-center gap-2 w-full justify-between">
                                <div className="relative w-full">
                                    {/* Direct search input - no SearchBar wrapper component */}
                                    <div className="flex items-center space-x-2 mt-6">
                                        <div className="relative flex-1">
                                            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                                            <Input
                                                placeholder="Search by invoice or customer..."
                                                value={searchTerm}
                                                onChange={(e) => setSearchTerm(e.target.value)}
                                                className="pl-8"
                                            />
                                        </div>
                                    </div>
                                </div>
                                <StatusFilter />
                                <PaymentStatusFilter />
                                <CustomerFilter />
                                <SalesPersonFilter />
                                <DateFilter
                                    label="From Date"
                                    value={dateFromFilter}
                                    onChange={setDateFromFilter}
                                />
                                <DateFilter
                                    label="To Date"
                                    value={dateToFilter}
                                    onChange={setDateToFilter}
                                />
                                {(searchTerm || statusFilter !== "all" || paymentStatusFilter !== "all" || customerFilter !== "all" || salesPersonFilter !== "all" || dateFromFilter || dateToFilter) && (
                                    <div className="flex items-end h-full">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={clearFilters}
                                            className="h-8 px-2 text-gray-500 hover:text-red-600 mb-1"
                                        >
                                            <X className="h-4 w-4 mr-1" />
                                            Clear Filters
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </CardHeader>
                    <CardContent className="p-0">
                        <Table className="text-xs">
                            <TableHeader>
                                <TableRow className="bg-gray-100">
                                    <TableHead>Invoice Number</TableHead>
                                    <TableHead>Date</TableHead>
                                    <TableHead>Customer</TableHead>
                                    <TableHead>Sales Order</TableHead>
                                    <TableHead>Delivery Order</TableHead>
                                    <TableHead>Amount (LKR)</TableHead>
                                    <TableHead>Payment Status</TableHead>
                                    <TableHead>DO Status</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead>Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {invoices.map((invoice) => (
                                    <TableRow key={invoice.id}>
                                        <TableCell className="py-2">
                                            <div>
                                                <div className="font-medium">{invoice.invoiceNumber}</div>
                                                <div className="text-xs text-muted-foreground">{invoice.isTaxInvoice ? " (Tax Invoice)" : ""}</div>
                                            </div>
                                        </TableCell>
                                        <TableCell className="py-2">{format(new Date(invoice.invoiceDate), "yyyy-MM-dd")}</TableCell>
                                        <TableCell className="py-2">
                                            <div className="">{invoice.customer?.name}
                                                <span> • </span>
                                                <span className={`px-2 py-1 rounded text-xs font-xs ${invoice.SalesOrder?.isDelivery
                                                    ? 'bg-green-100 text-green-700'
                                                    : 'bg-blue-100 text-blue-700'
                                                    }`}>
                                                    {invoice.SalesOrder?.isDelivery ? 'Delivery' : 'Pickup'}
                                                </span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="py-2">
                                            {invoice.SalesOrder?.orderNumber ||
                                                (invoice.salesOrderId ? invoice.salesOrderId : "-")}
                                        </TableCell>
                                        <TableCell className="py-2">
                                            {invoice.deliveryOrderId ? invoice.DeliveryOrder?.doNumber : "-"}
                                        </TableCell>
                                        <TableCell className="py-2 text-right">
                                            {Number(invoice.totalAmount || 0.00).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </TableCell>
                                        <TableCell className="py-2">{getPaymentStatusBadge(invoice)}</TableCell>
                                        <TableCell className="py-2">{getStatusBadge(invoice.DeliveryOrder?.status ? invoice.DeliveryOrder.status : "Pending")}</TableCell>
                                        <TableCell className="py-2">{getStatusBadge(invoice.status || "Pending")}</TableCell>
                                        <TableCell className="py-2">
                                            <div className="flex space-x-2">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => handleView(invoice)}
                                                    className="text-blue-600 h-7 w-7 p-0"
                                                >
                                                    <Eye className="h-4 w-4" />
                                                </Button>
                                                {(!invoice.status || invoice.status === "Approved") && (
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => printInvoice(invoice)}
                                                        className="text-purple-600 h-7 w-7 p-0"
                                                        title="Print PDF"
                                                    >
                                                        <Printer className="h-4 w-4" />
                                                    </Button>
                                                )}
                                                {invoice.status === "Approved" && (
                                                    <AlertDialog>
                                                        <AlertDialogTrigger asChild>
                                                            {/* <Button
                                                                 variant="outline"
                                                                 size="sm"
                                                                 className="h-7 w-7 p-0 text-red-600 hover:text-white hover:border-red-800 hover:bg-red-700"
                                                                 title="Cancel Invoice"
                                                                 onClick={() => setCancelReason("")}
                                                             >
                                                                 <XCircle className="h-4 w-4" />
                                                             </Button> */}
                                                        </AlertDialogTrigger>
                                                        <AlertDialogContent>
                                                            <AlertDialogHeader>
                                                                <AlertDialogTitle className="text-red-600">Are you sure?</AlertDialogTitle>
                                                                <AlertDialogDescription>
                                                                    <br />
                                                                    This action cannot be undone. This will permanently cancel the invoice.
                                                                    <div className="mt-4">
                                                                        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Reason:</label>
                                                                        <Textarea
                                                                            value={cancelReason}
                                                                            onChange={(e) => setCancelReason(e.target.value)}
                                                                            placeholder="Enter reason for cancellation..."
                                                                            className="w-full mt-2 min-h-[100px]"
                                                                        />
                                                                    </div>
                                                                </AlertDialogDescription>
                                                            </AlertDialogHeader>
                                                            <AlertDialogFooter>
                                                                <AlertDialogCancel onClick={() => setCancelReason("")}>No</AlertDialogCancel>
                                                                <AlertDialogAction
                                                                    className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                                                                    onClick={() => handleCancelInvoice(invoice.id!)}>Yes, Cancel</AlertDialogAction>
                                                            </AlertDialogFooter>
                                                        </AlertDialogContent>
                                                    </AlertDialog>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                                {invoices.length === 0 && (
                                    <TableRow>
                                        {loading ?
                                            <TableCell colSpan={10} className="text-center text-muted-foreground py-8">
                                                {"Loading Invoices..."}
                                            </TableCell>
                                            :
                                            <TableCell colSpan={10} className="text-center py-8">
                                                {totalInvoices === 0 ? (
                                                    <div className="flex flex-col items-center space-y-2">
                                                        <FileText className="h-8 w-8 text-muted-foreground" />
                                                        <p className="text-muted-foreground">
                                                            {(searchTerm || statusFilter !== "all" || paymentStatusFilter !== "all" || customerFilter !== "all" || salesPersonFilter !== "all" || dateFromFilter || dateToFilter)
                                                                ? "No invoices match your search criteria"
                                                                : "No invoices found"
                                                            }
                                                        </p>
                                                        {(searchTerm || statusFilter !== "all" || paymentStatusFilter !== "all" || customerFilter !== "all" || salesPersonFilter !== "all" || dateFromFilter || dateToFilter) && (
                                                            <Button variant="outline" onClick={clearFilters} className="mt-2">
                                                                Clear filters
                                                            </Button>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="text-muted-foreground">
                                                        <p>No invoices on this page</p>
                                                    </div>
                                                )}
                                            </TableCell>
                                        }
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                        <ResultsSummary />
                        <PaginationControls />
                    </CardContent>
                </Card>
            </div>
        </ERPLayout>
    )
}

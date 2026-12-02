"use client"

import { useState, useEffect, useMemo } from "react"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/hooks/use-toast"
import {
    Package,
    Search,
    Save,
    RotateCcw,
    CheckCircle2,
    Ban,
    ShieldCheck,
    ShieldAlert,
    Loader2,
    CheckSquare,
    Square,
} from "lucide-react"
import { usersApi, itemsApi, categoriesApi, type User, type Item } from "@/lib/api"

interface CategoryOption {
    id: number
    name: string
}

export default function AssignProductsPage() {
    const { toast } = useToast()

    const [salesPersons, setSalesPersons] = useState<User[]>([])
    const [selectedSalesPersonId, setSelectedSalesPersonId] = useState<string | null>(null)

    const [allItems, setAllItems] = useState<Item[]>([])
    const [categories, setCategories] = useState<CategoryOption[]>([])

    const [isRestricted, setIsRestricted] = useState(false)
    const [allowedItemIds, setAllowedItemIds] = useState<Set<number>>(new Set())
    const [savedAllowedItemIds, setSavedAllowedItemIds] = useState<Set<number>>(new Set())

    const [isLoadingSalesPersons, setIsLoadingSalesPersons] = useState(false)
    const [isLoadingItems, setIsLoadingItems] = useState(false)
    const [isLoadingRepItems, setIsLoadingRepItems] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [isResetting, setIsResetting] = useState(false)

    const [searchTerm, setSearchTerm] = useState("")
    const [selectedCategory, setSelectedCategory] = useState<string>("ALL")
    const [accessFilter, setAccessFilter] = useState<"ALL" | "ALLOWED" | "BLOCKED">("ALL")

    useEffect(() => {
        loadInitialData()
    }, [])

    useEffect(() => {
        if (selectedSalesPersonId && !isLoadingItems) {
            loadRepProducts(Number(selectedSalesPersonId), allItems)
        } else if (!selectedSalesPersonId) {
            setIsRestricted(false)
            setAllowedItemIds(new Set())
            setSavedAllowedItemIds(new Set())
        }
    }, [selectedSalesPersonId, allItems, isLoadingItems])

    const loadInitialData = async () => {
        try {
            setIsLoadingSalesPersons(true)
            setIsLoadingItems(true)
            const [reps, rawItems, rawCategories] = await Promise.all([
                usersApi.getSalesPersons(),
                itemsApi.getAll(),
                categoriesApi.getAll().catch(() => []),
            ])

            setSalesPersons(Array.isArray(reps) ? reps : [])

            const itemsList: Item[] = Array.isArray(rawItems)
                ? rawItems
                : Array.isArray((rawItems as any)?.data)
                    ? (rawItems as any).data
                    : []

            // Only show active direct-sale finished products (matching mobile sales app catalog)
            const sellableItems = itemsList
                .filter(
                    (item) =>
                        (item.status || "active").toLowerCase() === "active" &&
                        !item.doNotAllowDirectSale &&
                        !item.isProductionRawMaterial
                )
                .sort((a, b) => a.name.localeCompare(b.name))

            setAllItems(sellableItems)

            const catList: CategoryOption[] = Array.isArray(rawCategories)
                ? rawCategories
                : Array.isArray((rawCategories as any)?.data)
                    ? (rawCategories as any).data
                    : []
            setCategories(catList)
        } catch (error) {
            console.error("Failed to load initial data:", error)
            toast({
                title: "Error",
                description: "Failed to load sales persons or products.",
                variant: "destructive",
            })
        } finally {
            setIsLoadingSalesPersons(false)
            setIsLoadingItems(false)
        }
    }

    const loadRepProducts = async (userId: number, itemsList: Item[]) => {
        try {
            setIsLoadingRepItems(true)
            const res = await usersApi.getAssignedItems(userId)
            setIsRestricted(res.isRestricted)

            if (res.isRestricted) {
                const allowed = new Set(res.allowedItemIds.map(Number))
                setAllowedItemIds(allowed)
                setSavedAllowedItemIds(new Set(allowed))
            } else {
                // Unrestricted rep can currently sell all active sellable products
                const allIds = new Set(itemsList.map((i) => i.id))
                setAllowedItemIds(allIds)
                setSavedAllowedItemIds(new Set(allIds))
            }
        } catch (error) {
            console.error("Failed to load sales rep products:", error)
            toast({
                title: "Error",
                description: "Failed to load product permissions for this sales rep.",
                variant: "destructive",
            })
        } finally {
            setIsLoadingRepItems(false)
        }
    }

    const categoryMap = useMemo(() => {
        const map: Record<number, string> = {}
        categories.forEach((c) => {
            map[c.id] = c.name
        })
        return map
    }, [categories])

    const hasUnsavedChanges = useMemo(() => {
        if (!selectedSalesPersonId) return false
        if (allowedItemIds.size !== savedAllowedItemIds.size) return true
        for (const id of allowedItemIds) {
            if (!savedAllowedItemIds.has(id)) return true
        }
        return false
    }, [selectedSalesPersonId, allowedItemIds, savedAllowedItemIds])

    const filteredItems = useMemo(() => {
        const q = searchTerm.trim().toLowerCase()
        return allItems.filter((item) => {
            const catName = (item as any).Category?.name || categoryMap[item.categoryId] || ""
            const matchesSearch =
                !q ||
                item.name.toLowerCase().includes(q) ||
                (item.sku && item.sku.toLowerCase().includes(q)) ||
                catName.toLowerCase().includes(q)

            const matchesCategory =
                selectedCategory === "ALL" || String(item.categoryId) === selectedCategory

            const isAllowed = allowedItemIds.has(item.id)
            const matchesAccess =
                accessFilter === "ALL" ||
                (accessFilter === "ALLOWED" && isAllowed) ||
                (accessFilter === "BLOCKED" && !isAllowed)

            return matchesSearch && matchesCategory && matchesAccess
        })
    }, [allItems, categoryMap, searchTerm, selectedCategory, accessFilter, allowedItemIds])

    const allowedCount = useMemo(() => {
        return allItems.filter((i) => allowedItemIds.has(i.id)).length
    }, [allItems, allowedItemIds])

    const blockedCount = Math.max(0, allItems.length - allowedCount)

    const toggleItem = (itemId: number) => {
        setAllowedItemIds((prev) => {
            const next = new Set(prev)
            if (next.has(itemId)) {
                next.delete(itemId)
            } else {
                next.add(itemId)
            }
            return next
        })
    }

    const handleAllowAllFiltered = () => {
        setAllowedItemIds((prev) => {
            const next = new Set(prev)
            filteredItems.forEach((item) => next.add(item.id))
            return next
        })
    }

    const handleBlockAllFiltered = () => {
        setAllowedItemIds((prev) => {
            const next = new Set(prev)
            filteredItems.forEach((item) => next.delete(item.id))
            return next
        })
    }

    const handleSave = async () => {
        if (!selectedSalesPersonId) return
        try {
            setIsSaving(true)
            const selectedIds = Array.from(allowedItemIds)
            await usersApi.setAssignedItems(Number(selectedSalesPersonId), selectedIds)

            setIsRestricted(true)
            setSavedAllowedItemIds(new Set(selectedIds))

            toast({
                title: "Product Access Saved",
                description: `${selectedIds.length} product(s) allowed, ${Math.max(0, allItems.length - selectedIds.length)} blocked for this sales rep.`,
            })
        } catch (error: any) {
            console.error("Failed to save product permissions:", error)
            toast({
                title: "Error",
                description: error?.message || "Failed to save product permissions.",
                variant: "destructive",
            })
        } finally {
            setIsSaving(false)
        }
    }

    const handleResetRestrictions = async () => {
        if (!selectedSalesPersonId) return
        try {
            setIsResetting(true)
            await usersApi.resetAssignedItems(Number(selectedSalesPersonId))

            const allIds = new Set(allItems.map((i) => i.id))
            setIsRestricted(false)
            setAllowedItemIds(allIds)
            setSavedAllowedItemIds(new Set(allIds))

            toast({
                title: "Restrictions Cleared",
                description: "This sales rep can now sell all active products.",
            })
        } catch (error: any) {
            console.error("Failed to reset product permissions:", error)
            toast({
                title: "Error",
                description: error?.message || "Failed to clear product restrictions.",
                variant: "destructive",
            })
        } finally {
            setIsResetting(false)
        }
    }

    const selectedSalesPerson = salesPersons.find(
        (p) => p.id.toString() === selectedSalesPersonId
    )

    return (
        <ERPLayout>
            <div className="space-y-6">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold flex items-center gap-2">
                            <Package className="h-6 w-6" />
                            Assign Products to Sales Reps
                        </h1>
                        <p className="text-muted-foreground text-sm">
                            Control which products each sales representative is allowed to view and sell in the mobile sales app
                        </p>
                    </div>
                </div>

                {/* Sales Person Selector */}
                <Card>
                    <CardHeader>
                        <CardTitle>Sales Rep Selection</CardTitle>
                        <CardDescription>
                            Select a sales rep to allow or block specific products for their mobile ordering catalog
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                            <div className="w-full max-w-md">
                                <Select
                                    value={selectedSalesPersonId || ""}
                                    onValueChange={(val) => {
                                        setSelectedSalesPersonId(val)
                                        setSearchTerm("")
                                        setSelectedCategory("ALL")
                                        setAccessFilter("ALL")
                                    }}
                                    disabled={isLoadingSalesPersons}
                                >
                                    <SelectTrigger>
                                        <SelectValue
                                            placeholder={
                                                isLoadingSalesPersons ? "Loading sales reps..." : "Select Sales Rep"
                                            }
                                        />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {salesPersons.map((person) => (
                                            <SelectItem key={person.id} value={person.id.toString()}>
                                                {person.fullName ? `${person.fullName} (${person.username})` : person.username}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            {selectedSalesPersonId && !isLoadingRepItems && (
                                <div className="flex flex-wrap items-center gap-2">
                                    {isRestricted ? (
                                        <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400 gap-1.5 py-1 px-2.5">
                                            <ShieldAlert className="h-3.5 w-3.5" />
                                            Custom Restrictions Active
                                        </Badge>
                                    ) : (
                                        <Badge variant="outline" className="border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 gap-1.5 py-1 px-2.5">
                                            <ShieldCheck className="h-3.5 w-3.5" />
                                            Unrestricted (All Products Allowed)
                                        </Badge>
                                    )}
                                    <Badge variant="secondary" className="py-1 px-2.5">
                                        {allowedCount} Allowed
                                    </Badge>
                                    <Badge
                                        variant={blockedCount > 0 ? "destructive" : "outline"}
                                        className="py-1 px-2.5"
                                    >
                                        {blockedCount} Blocked
                                    </Badge>
                                </div>
                            )}
                        </div>
                    </CardContent>
                </Card>

                {/* Product Permissions Matrix */}
                {selectedSalesPersonId && (
                    <Card>
                        <CardHeader className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            <div>
                                <CardTitle className="flex items-center gap-2">
                                    <span>
                                        Allowed Products for{" "}
                                        {selectedSalesPerson?.fullName || selectedSalesPerson?.username}
                                    </span>
                                    {hasUnsavedChanges && (
                                        <Badge variant="outline" className="border-blue-500 text-blue-600 text-xs">
                                            Unsaved Changes
                                        </Badge>
                                    )}
                                </CardTitle>
                                <CardDescription className="mt-1">
                                    {isRestricted
                                        ? "Toggle products ON to allow or OFF to block for this sales rep, then click Save Changes."
                                        : "No restrictions are set yet — all products are currently allowed. Toggle OFF any products you want to block and click Save Changes."}
                                </CardDescription>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                {isRestricted && (
                                    <Button
                                        variant="outline"
                                        onClick={handleResetRestrictions}
                                        disabled={isResetting || isSaving || isLoadingRepItems}
                                    >
                                        {isResetting ? (
                                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        ) : (
                                            <RotateCcw className="h-4 w-4 mr-2" />
                                        )}
                                        Allow All (Reset)
                                    </Button>
                                )}
                                <Button
                                    onClick={handleSave}
                                    disabled={isSaving || isLoadingRepItems || (!hasUnsavedChanges && isRestricted)}
                                >
                                    {isSaving ? (
                                        <>
                                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                            Saving...
                                        </>
                                    ) : (
                                        <>
                                            <Save className="h-4 w-4 mr-2" />
                                            Save Changes
                                        </>
                                    )}
                                </Button>
                            </div>
                        </CardHeader>

                        <CardContent className="space-y-4">
                            {/* Filter Toolbar */}
                            <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                                <div className="flex flex-col sm:flex-row gap-3 flex-1">
                                    <div className="relative flex-1 max-w-sm">
                                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                                        <Input
                                            placeholder="Search product name, SKU, or category..."
                                            className="pl-9"
                                            value={searchTerm}
                                            onChange={(e) => setSearchTerm(e.target.value)}
                                        />
                                    </div>

                                    <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                                        <SelectTrigger className="w-full sm:w-[200px]">
                                            <SelectValue placeholder="All Categories" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="ALL">All Categories</SelectItem>
                                            {categories.map((cat) => (
                                                <SelectItem key={cat.id} value={cat.id.toString()}>
                                                    {cat.name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>

                                    <Select
                                        value={accessFilter}
                                        onValueChange={(v) => setAccessFilter(v as "ALL" | "ALLOWED" | "BLOCKED")}
                                    >
                                        <SelectTrigger className="w-full sm:w-[160px]">
                                            <SelectValue placeholder="Filter Status" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="ALL">All Statuses</SelectItem>
                                            <SelectItem value="ALLOWED">Allowed Only</SelectItem>
                                            <SelectItem value="BLOCKED">Blocked Only</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div className="flex items-center gap-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={handleAllowAllFiltered}
                                        disabled={filteredItems.length === 0 || isLoadingRepItems}
                                    >
                                        <CheckSquare className="h-4 w-4 mr-1.5" />
                                        Allow Shown
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={handleBlockAllFiltered}
                                        disabled={filteredItems.length === 0 || isLoadingRepItems}
                                    >
                                        <Square className="h-4 w-4 mr-1.5" />
                                        Block Shown
                                    </Button>
                                </div>
                            </div>

                            {/* Products Table */}
                            {isLoadingItems || isLoadingRepItems ? (
                                <div className="flex flex-col items-center justify-center h-48">
                                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        Loading product permissions...
                                    </p>
                                </div>
                            ) : filteredItems.length === 0 ? (
                                <div className="flex flex-col items-center justify-center h-40 border-2 border-dashed rounded-lg text-muted-foreground">
                                    <Package className="h-10 w-10 mb-2 opacity-20" />
                                    <p>No matching products found.</p>
                                </div>
                            ) : (
                                <div className="border rounded-md overflow-hidden">
                                    <Table>
                                        <TableHeader className="bg-muted/50">
                                            <TableRow>
                                                <TableHead className="w-[80px]">Allow</TableHead>
                                                <TableHead>Product Name</TableHead>
                                                <TableHead>SKU</TableHead>
                                                <TableHead>Category</TableHead>
                                                <TableHead>Unit</TableHead>
                                                <TableHead className="text-right">Selling Price</TableHead>
                                                <TableHead className="w-[120px] text-right">Status</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {filteredItems.map((item) => {
                                                const isAllowed = allowedItemIds.has(item.id)
                                                const catName =
                                                    (item as any).Category?.name ||
                                                    categoryMap[item.categoryId] ||
                                                    "-"

                                                return (
                                                    <TableRow
                                                        key={item.id}
                                                        className={`cursor-pointer transition-colors ${
                                                            isAllowed
                                                                ? "hover:bg-muted/40"
                                                                : "bg-destructive/5 hover:bg-destructive/10"
                                                        }`}
                                                        onClick={() => toggleItem(item.id)}
                                                    >
                                                        <TableCell
                                                            className="py-2.5"
                                                            onClick={(e) => e.stopPropagation()}
                                                        >
                                                            <Switch
                                                                checked={isAllowed}
                                                                onCheckedChange={() => toggleItem(item.id)}
                                                                aria-label={`Toggle access for ${item.name}`}
                                                            />
                                                        </TableCell>
                                                        <TableCell className="font-medium py-2.5">
                                                            {item.name}
                                                        </TableCell>
                                                        <TableCell className="text-sm text-muted-foreground py-2.5">
                                                            {item.sku || "-"}
                                                        </TableCell>
                                                        <TableCell className="text-sm py-2.5">
                                                            <Badge variant="outline" className="font-normal">
                                                                {catName}
                                                            </Badge>
                                                        </TableCell>
                                                        <TableCell className="text-sm text-muted-foreground py-2.5">
                                                            {item.unit || "Pcs"}
                                                        </TableCell>
                                                        <TableCell className="text-sm text-right py-2.5">
                                                            {item.sellingPrice != null
                                                                ? `LKR ${Number(item.sellingPrice).toLocaleString()}`
                                                                : "-"}
                                                        </TableCell>
                                                        <TableCell className="text-right py-2.5">
                                                            {isAllowed ? (
                                                                <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white gap-1">
                                                                    <CheckCircle2 className="h-3 w-3" />
                                                                    Allowed
                                                                </Badge>
                                                            ) : (
                                                                <Badge variant="destructive" className="gap-1">
                                                                    <Ban className="h-3 w-3" />
                                                                    Blocked
                                                                </Badge>
                                                            )}
                                                        </TableCell>
                                                    </TableRow>
                                                )
                                            })}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}

                            <div className="text-xs text-muted-foreground flex items-center justify-between pt-1">
                                <span>
                                    Showing {filteredItems.length} of {allItems.length} active products
                                </span>
                                <span>
                                    Changes take effect immediately on the sales app once saved.
                                </span>
                            </div>
                        </CardContent>
                    </Card>
                )}
            </div>
        </ERPLayout>
    )
}
